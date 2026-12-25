import { manualQA } from './manual-qa.ts'
import { SyncFailure, syncRequest } from './sync-diagnostic.ts'
import { deliveryEvent, deliveryEvents, validateRun } from './delivery-events.ts'
import { validKey } from './jira.ts'
import { platform } from './platform.ts'
import { targetPlan } from './targets.ts'
import { eventPlan } from './workflow-profiles.ts'

export async function verifyClaim(run: string, key: string, change: string) {
  validateRun(run)
  if (!validKey(key) || !/^\d+$/.test(change)) throw new Error('Invalid approval identity')
  const claim = await read(
    platform.repository + '/contents/approvals/' + key + '-' + change + '.json?ref=run-log',
    'claim',
  )
  if (claim.runId !== run)
    throw new SyncFailure('claim', 'approval_mismatch', 'Unbound delivery', 200)
}

async function read(path: string, stage: 'claim' | 'evidence' = 'evidence') {
  return syncRequest(
    stage,
    () =>
      fetch('https://api.github.com/repos/' + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/vnd.github.raw+json' },
      }),
    200,
    'Delivery evidence',
  )
}

export async function observeDelivery(run: string, manual = false) {
  validateRun(run)
  const folder = manual ? 'manual-qa' : 'runs'
  const record = await read(
    platform.repository + '/contents/' + folder + '/' + run + '-1.json?ref=run-log',
  )
  if (
    manual &&
    (record.manualChange !== manualQA.id ||
      record.targetRepo !== manualQA.target ||
      record.risk !== 'R0' ||
      record.outcome !== 'pr' ||
      record.model !== null ||
      record.costUsd !== 0 ||
      record.turns !== 0 ||
      typeof record.manualHead !== 'string' ||
      !/^[a-f0-9]{40}$/.test(record.manualHead))
  )
    throw new SyncFailure('evidence', 'evidence_mismatch', 'Invalid manual delivery')
  const events = deliveryEvents(run, record)
  let branchChange: string | null = null
  let open = false
  let mergeSha: string | null = null
  const repo = targetPlan(record.targetRepo).repository
  if (record.prNumber !== null) {
    const pr = await read(repo + '/pulls/' + record.prNumber)
    const prefix = 'ai/jira-' + record.ticket + '-'
    if (
      pr.number !== record.prNumber ||
      (manual &&
        (pr.head?.sha !== record.manualHead || pr.merged_by?.login !== platform.operator)) ||
      pr.html_url !== record.prUrl ||
      pr.user?.login !== platform.appSlug + '[bot]' ||
      pr.base?.repo?.full_name !== repo ||
      pr.base.ref !== platform.defaultBranch ||
      pr.head?.repo?.full_name !== repo ||
      typeof pr.head.ref !== 'string' ||
      !pr.head.ref.startsWith(prefix) ||
      !/^\d+$/.test(pr.head.ref.slice(prefix.length))
    )
      throw new SyncFailure('evidence', 'evidence_mismatch', 'Pull request evidence mismatch', 200)
    branchChange = pr.head.ref.slice(prefix.length)
    open = pr.state === 'open' && pr.merged === false
    if (
      pr.merged === true &&
      pr.state === 'closed' &&
      Number.isFinite(Date.parse(pr.merged_at)) &&
      typeof pr.merge_commit_sha === 'string' &&
      /^[a-f0-9]{40}$/.test(pr.merge_commit_sha)
    ) {
      mergeSha = pr.merge_commit_sha
      if (manual) {
        const merged = await read(repo + '/git/commits/' + mergeSha)
        if (
          merged.sha !== mergeSha ||
          typeof record.manualTree !== 'string' ||
          !/^[a-f0-9]{40}$/.test(record.manualTree) ||
          merged.tree?.sha !== record.manualTree
        )
          throw new SyncFailure('evidence', 'evidence_mismatch', 'Manual QA tree mismatch')
      }
      events.push(deliveryEvent(run, 'merged'))
      const environment = platform.workflow.deployments.get(record.targetRepo)
      if (
        environment &&
        (await deployed(repo, environment, pr.merge_commit_sha, Date.parse(pr.merged_at)))
      )
        events.push(deliveryEvent(run, 'deployed'))
    }
  }
  return {
    ticket: record.ticket,
    target: record.targetRepo,
    prNumber: record.prNumber,
    mergeSha,
    open,
    branchChange,
    events: events.map(({ id, event }) => ({ id, ...eventPlan(platform.workflow, event) })),
  }
}

async function deployed(repo: string, environment: string, sha: string, mergedAt: number) {
  const query = new URLSearchParams({
    environment,
    ref: platform.defaultBranch,
    per_page: '1',
  })
  const [deployment] = await read(repo + '/deployments?' + query)
  if (
    !deployment ||
    deployment.sha !== sha ||
    deployment.ref !== platform.defaultBranch ||
    deployment.environment !== environment ||
    deployment.performed_via_github_app?.slug !== 'github-actions' ||
    !Number.isSafeInteger(deployment.id) ||
    deployment.id < 1 ||
    !(Date.parse(deployment.created_at) >= mergedAt)
  )
    return false
  const [status] = await read(repo + '/deployments/' + deployment.id + '/statuses?per_page=1')
  const prefix = 'https://github.com/' + repo + '/actions/runs/'
  if (
    status?.state !== 'success' ||
    status.environment !== environment ||
    !(Date.parse(status.created_at) >= Date.parse(deployment.created_at)) ||
    typeof status.log_url !== 'string' ||
    !status.log_url.startsWith(prefix)
  )
    return false
  const match = /^([1-9]\d*)\/job\/([1-9]\d*)$/.exec(status.log_url.slice(prefix.length))
  if (!match) return false
  const job = await read(repo + '/actions/jobs/' + match[2])
  return (
    job.html_url === status.log_url &&
    String(job.run_id) === match[1] &&
    String(job.id) === match[2] &&
    job.head_sha === sha &&
    job.head_branch === platform.defaultBranch &&
    job.status === 'completed' &&
    job.conclusion === 'success'
  )
}
