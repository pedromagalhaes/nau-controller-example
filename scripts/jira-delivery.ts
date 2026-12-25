import { ticketPreflight } from './ticket-preflight.ts'
import { manualQA, requireManualTicket } from './manual-qa.ts'
import { publicBlockRules } from './gate.ts'
import { approvalValue, defaultAgent } from './agent-profiles.ts'
import { approvalMarker } from './jira-dry-run.ts'
import { deliveryTicket, type JiraIssue } from './delivery-ticket.ts'
import { platform } from './platform.ts'
import { validKey, type latestJiraChange } from './jira.ts'
import { buildPrompt } from './prompt.ts'
import { analysisPrompt } from './requirements.ts'
import { targetPlan } from './targets.ts'
import { parseAgentResult, parseCliOutput } from './report.ts'

export const sandbox = platform.repository

type Reservation = {
  runId: string
  baseSha: string
  approval: string
  revision: string
}

export function reservationReceipt(binding: Reservation, reservedAt: number) {
  if (
    !/^[1-9]\d*$/.test(binding.runId) ||
    !/^[a-f0-9]{40}$/.test(binding.baseSha) ||
    !Number.isSafeInteger(reservedAt) ||
    reservedAt <= 0
  )
    throw new Error('Invalid delivery reservation')
  return JSON.stringify({
    runId: binding.runId,
    baseSha: binding.baseSha,
    approval: binding.approval,
    revision: binding.revision,
    reservedAt,
  })
}

export function publicationTime(receipt: string, binding: Reservation, now: number) {
  let reservedAt
  try {
    reservedAt = JSON.parse(receipt)?.reservedAt
  } catch {
    throw new Error('Invalid delivery reservation')
  }
  if (receipt !== reservationReceipt(binding, reservedAt))
    throw new Error('Delivery reservation mismatch')
  if (!Number.isSafeInteger(now) || now < reservedAt || now - reservedAt > 30 * 60_000)
    throw new Error('Delivery publication window expired')
  return reservedAt
}

export function authorize(
  ticket: JiraIssue,
  change: Awaited<ReturnType<typeof latestJiraChange>>,
  approver: string,
  target: string,
  changeId: string,
  enabled: string,
  now = Date.now(),
  agent: string = defaultAgent,
  manual = false,
) {
  approvalMarker(ticket, change, approver, now)
  const plan = targetPlan(target)
  if (manual) requireManualTicket(ticket)
  else if (ticket.title === manualQA.title) throw new Error('Manual QA requires explicit mode')
  const expected = manual
    ? [ticket.key, changeId, target, 'manual-qa', manualQA.id].join(':')
    : approvalValue(ticket.key, changeId, target, agent)
  if (change.id !== changeId || ticket.requestedTarget !== plan.name || enabled !== expected)
    throw new Error('Delivery approval mismatch')
  if (!manual) {
    const restriction = ticketPreflight(ticket)
    if (restriction) throw new Error('AI delivery blocked before spending: ' + restriction)
  }
  return {
    plan,
    analysis: manual ? '' : analysisPrompt(deliveryTicket(ticket)),
    prompt: manual ? '' : buildPrompt(deliveryTicket(ticket), agent),
    claim: 'approvals/' + ticket.key + '-' + change.id + '.json',
  }
}

export async function claimOnce(path: string, token: string, sha: string, runId: string) {
  const identity = /^approvals\/([^/]+)-\d+\.json$/.exec(path)
  if (
    !/^[1-9]\d{0,19}$/.test(runId) ||
    !identity ||
    !validKey(identity[1]!) ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !token
  )
    throw new Error('Invalid claim')
  const response = await fetch('https://api.github.com/repos/' + sandbox + '/contents/' + path, {
    method: 'PUT',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branch: 'run-log',
      message: 'Reserve Jira delivery ' + path,
      content: Buffer.from(JSON.stringify({ baseSha: sha, runId })).toString('base64'),
    }),
  })
  if (response.status !== 201)
    throw new Error('Approval not reserved (HTTP ' + response.status + ')')
}

export function publicResult(result: string, cli: string, analysis?: string) {
  const parsed = parseAgentResult(result)
  const decision = parsed?.decision
  const run = JSON.parse(cli)
  if (
    !parsed ||
    typeof decision !== 'string' ||
    run.is_error !== false ||
    run.subtype !== 'success'
  )
    throw new Error('No successful agent result')
  const metrics = parseCliOutput(cli)
  if (analysis) {
    const first = parseCliOutput(analysis)
    for (const key of ['turns', 'costUsd', 'durationMs'] as const) {
      const a = first[key]
      const b = metrics[key]
      metrics[key] = a === null || b === null ? null : a + b
    }
  }
  return {
    decision,
    ...(parsed.scopeReason ? { scopeReason: parsed.scopeReason } : {}),
    ...(parsed.needsInfoReason ? { needsInfoReason: parsed.needsInfoReason } : {}),
    ...metrics,
  }
}

export function deliveryReport(
  target: string,
  decision: string,
  level: string,
  steps: Record<string, string>,
  checksJob: string,
) {
  const plan = targetPlan(target)
  if (!['', 'R0', 'R1', 'R2', 'R3'].includes(level)) throw new Error('Invalid gate verdict')
  const checks = plan.checks.map((name) => ({ name, passed: steps[name] === 'success' }))
  const risk = level || null
  if (decision === 'needs_info' || decision === 'out_of_scope')
    return { outcome: decision, risk, checks: [] }
  if (decision !== 'implement' || !risk) return { outcome: 'failed', risk, checks: [] }
  if (level === 'R3') return { outcome: 'blocked', risk, checks: [] }
  if (checksJob !== 'success' || checks.some((c) => !c.passed))
    return { outcome: 'failed', risk, checks }
  return { outcome: level === 'R2' ? 'pr_draft' : 'pr', risk, checks }
}

export function blockDiagnostic(outcome: string, preflight?: string, gate?: string) {
  if (outcome !== 'blocked') return {}
  if (gate !== undefined && gate !== '') {
    if (preflight !== '[]') throw new Error('Inconsistent R3 verdicts')
    return { blockedPhase: 'gate', blockedRules: publicBlockRules(gate) }
  }
  return { blockedPhase: 'preflight', blockedRules: publicBlockRules(preflight ?? '[]') }
}
