import { scopeInstruction } from './scope-guide.ts'
import { manualQA } from './manual-qa.ts'
import { deliveryEvent, deliveryEvents } from './delivery-events.ts'
import { awaitBaseline } from './baseline.ts'
import { codexResult } from './codex-result.ts'
import { clarificationDiagnostic } from './clarification.ts'
import { analysisSchema } from './requirements.ts'
import { agentProfile } from './agent-profiles.ts'
import { appendFileSync, existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import {
  authorize,
  blockDiagnostic,
  claimOnce,
  reservationReceipt,
  publicationTime,
  deliveryReport,
  publicResult,
  sandbox,
} from './jira-delivery.ts'
import { readJiraIssue, latestJiraChange } from './jira.ts'
import { resolveTarget, targetPlan, verifyTargetRevision } from './targets.ts'
import { platform, verifyController } from './platform.ts'

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error('Missing ' + name)
  return value
}
function output(key: string, value: string) {
  if (/[\r\n]/.test(value)) throw new Error('Invalid job output')
  appendFileSync(required('GITHUB_OUTPUT'), key + '=' + value + '\n')
}
const mode = process.argv[2]
const manual = process.env.MANUAL_QA === 'true'
const target = required('AGENT_TARGET')
const plan = targetPlan(target)
const temp = required('RUNNER_TEMP')
verifyController(process.env, 'delivery')
if (mode === 'pin') {
  const pinned = await resolveTarget(target, required('GITHUB_TOKEN'))
  const deliveryMode = required('DELIVERY_MODE')
  if (deliveryMode === 'deliver') {
    await awaitBaseline(
      {
        key: required('JIRA_KEY'),
        change: required('CHANGE_ID'),
        target,
        sha: pinned.sha,
        controller: required('GITHUB_SHA'),
      },
      required('GITHUB_TOKEN'),
    )
  } else if (deliveryMode !== 'access') throw new Error('Invalid delivery mode')
  output('target', plan.name)
  output('branch', platform.defaultBranch)
  output('app', platform.appSlug)
  output('budget', String(platform.perRunUsd))
  output('sha', pinned.sha)
  output('repository', plan.repository)
  console.log('Pinned target:', plan.repository, pinned.sha)
} else if (mode === 'claim' || mode === 'prepare' || mode === 'recheck') {
  const key = required('JIRA_KEY')
  const cloud = required('JIRA_CLOUD_ID')
  const auth =
    'Basic ' +
    Buffer.from(required('JIRA_EMAIL') + ':' + required('JIRA_API_TOKEN')).toString('base64')
  const ticket = await readJiraIssue(key, true, cloud, auth)
  const change = await latestJiraChange(key, cloud, auth)
  const sha = required('BASE_SHA')
  await verifyTargetRevision(target, required('GITHUB_TOKEN'), sha)
  const now = Date.now()
  const binding = {
    runId: required('GITHUB_RUN_ID'),
    baseSha: sha,
    approval: required('DELIVERY_APPROVAL'),
    revision: ticket.updated,
  }
  const approval = authorize(
    ticket,
    change,
    required('JIRA_APPROVER_ID'),
    target,
    required('CHANGE_ID'),
    binding.approval,
    mode === 'recheck' ? publicationTime(required('RESERVATION'), binding, now) : now,
    agentProfile(required('AGENT_PROFILE')).name,
    manual,
  )
  if (mode === 'claim') {
    const receipt = reservationReceipt(binding, now)
    await claimOnce(approval.claim, required('GH_TOKEN'), sha, binding.runId)
    output('reservation', receipt)
  }
  if (mode === 'prepare') {
    console.log('Delivery event:', JSON.stringify(deliveryEvent(binding.runId, 'started')))
    if (!manual) {
      writeFileSync(temp + '/analysis.md', approval.analysis, { mode: 0o600, flag: 'wx' })
      writeFileSync(temp + '/analysis-schema.json', JSON.stringify(analysisSchema), { flag: 'wx' })
      writeFileSync(temp + '/prompt.md', approval.prompt, { mode: 0o600, flag: 'wx' })
      const commands =
        required('AGENT_PROFILE') === 'codex'
          ? JSON.stringify({
              commands: plan.agentCommands,
              writableFiles: targetPlan(target, key).writableFiles ?? null,
            })
          : plan.agentCommands.join('\n') + '\n'
      writeFileSync(temp + '/agent-commands', commands, { flag: 'wx' })
    }
  }
} else if (mode === 'events') {
  const file = temp + '/run.json'
  const record = JSON.parse(readFileSync(file, 'utf8'))
  if (record.targetRepo !== target || record.ticket !== required('JIRA_KEY'))
    throw new Error('Delivery event mismatch')
  const events = deliveryEvents(required('GITHUB_RUN_ID'), record)
  writeFileSync(file, JSON.stringify({ ...record, deliveryEvents: events }))
  console.log('Delivery event:', JSON.stringify(events.at(-1)))
} else if (mode === 'result') {
  const read = (name: string) => readFileSync(temp + '/agent-output/' + name, 'utf8')
  const implementationStarted = existsSync(temp + '/agent-output/implementation.md')
  const metadata = manual
    ? { decision: 'implement', costUsd: 0, turns: 0, manualChange: manualQA.id }
    : agentProfile(required('AGENT_PROFILE')).name === 'codex'
      ? codexResult(read('agent-run.json'), read('proxy-log.jsonl'), read('duration-ms'))
      : publicResult(
          read('result.json'),
          read('agent-run.json'),
          implementationStarted ? read('analysis-run.json') : undefined,
        )
  if (!('manualChange' in metadata) && metadata.decision === 'needs_info') {
    const diagnostic = clarificationDiagnostic(metadata.needsInfoReason, implementationStarted)
    Object.assign(metadata, diagnostic.metadata)
    console.log(diagnostic.summary)
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, diagnostic.summary + '\n')
  }
  if (!('manualChange' in metadata) && metadata.decision === 'out_of_scope') {
    const scopePhase = implementationStarted ? 'implementation' : 'analysis'
    const patch = lstatSync(temp + '/agent-output/changes.patch', { throwIfNoEntry: false })
    const scopePatch = !patch?.isFile() ? 'unknown' : patch.size > 0 ? 'present' : 'empty'
    const instruction = scopeInstruction(metadata.scopeReason)
    Object.assign(metadata, { scopePhase, scopePatch, scopeInstruction: instruction })
    const message =
      'Agent scope decision: ' +
      scopePhase +
      ' / ' +
      (metadata.scopeReason ?? 'unspecified') +
      '. Patch: ' +
      scopePatch +
      '. Gate skipped. No patch uploaded. Reported instruction: ' +
      instruction
    console.log(message)
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n')
  }
  output('decision', metadata.decision)
  output('metrics', JSON.stringify(metadata))
} else if (mode === 'report') {
  const metadata = JSON.parse(required('METRICS'))
  const report = deliveryReport(
    target,
    metadata.decision,
    process.env.LEVEL ?? '',
    JSON.parse(required('CHECKS')),
    required('CHECKS_JOB'),
  )
  const ticket = required('JIRA_KEY')
  const runUrl = 'https://github.com/' + sandbox + '/actions/runs/' + required('GITHUB_RUN_ID')
  const record = {
    source: 'jira',
    ticket,
    targetRepo: target,
    baseSha: required('BASE_SHA'),
    model: manual ? null : agentProfile(required('AGENT_PROFILE')).model,
    createdAt: new Date().toISOString(),
    runUrl,
    ...metadata,
    ...report,
    ...blockDiagnostic(report.outcome, process.env.PREFLIGHT_RULES, process.env.GATE_RULES),
    prNumber: null,
    prUrl: null,
  }
  writeFileSync(temp + '/run.json', JSON.stringify(record))
  output('outcome', report.outcome)
} else throw new Error('Unknown operation')
