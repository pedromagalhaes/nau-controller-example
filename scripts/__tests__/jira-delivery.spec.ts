// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  authorize,
  blockDiagnostic,
  claimOnce,
  publicResult,
  deliveryReport,
  reservationReceipt,
  publicationTime,
} from '../jira-delivery.ts'
import { targetPlan } from '../targets.ts'

const ticket = {
  source: 'jira' as const,
  key: 'NAU-4',
  status: 'Ready for AI',
  updated: '2026-12-21T11:00:00Z',
  requestedTarget: 'nau-web',
  targetRepository: 'nau-web',
  title: 'Private title',
  description: 'Private description',
  requestType: 'Content',
  acceptanceCriteria: ['One'],
}
const change = { actor: 'reviewer', id: '123', created: ticket.updated }
const now = Date.parse(ticket.updated) + 500
const claudeApproval = 'NAU-4:123:nau-web'
const enabled = claudeApproval + ':codex'
const sha = 'a'.repeat(40)
const claim = 'approvals/NAU-4-123.json'
afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([
  'Pilot scope: validate intake and the existing baseline only. No implementation or AI delivery.',
  'Sem implementação.',
  'Do not use AI.',
])('refuses explicit scope restrictions before a claim', (description) => {
  expect(() =>
    authorize({ ...ticket, description }, change, 'reviewer', 'nau-web', '123', enabled, now),
  ).toThrow('ticket_delivery_prohibited')
})

it('binds a private prompt to the exact Jira transition and target', () => {
  const plan = authorize(ticket, change, 'reviewer', 'nau-web', '123', enabled, now)
  expect(plan.prompt).toContain('nau list')
  expect(() =>
    authorize(ticket, change, 'reviewer', 'nau-web', '123', claudeApproval, now),
  ).toThrow('approval mismatch')
  expect(plan.claim).toBe(claim)
  expect(plan.analysis).toContain(ticket.description)
  expect(plan.analysis).toContain('"acceptanceCriteria":["One"]')
  expect(plan.analysis).toContain('"requestedTarget":"nau-web"')
  expect(plan.prompt).toContain(ticket.description)
  expect(plan.plan.repository).toBe('pedromagalhaes/nau-web')
})

it.each([
  ['reviewer', 'nau-web', '123', '', now],
  ['reviewer', 'nau-web', '122', 'NAU-4:122:nau-web:codex', now],
  ['reviewer', 'nau-lib-ui', '123', 'NAU-4:123:nau-lib-ui:codex', now],
  ['reviewer', 'nau-web', '123', 'NAU-5:123:nau-web:codex', now],
  ['someone', 'nau-web', '123', enabled, now],
  ['reviewer', 'nau-web', '123', enabled, now + 900000],
] as const)(
  'rejects unauthorized delivery %s %s %s %s %s',
  (actor, target, id, permission, time) => {
    expect(() => authorize(ticket, change, actor, target, id, permission, time)).toThrow(
      /approval mismatch|Unapproved Jira actor|Stale Jira transition/,
    )
  },
)

it('creates the claim once without an update SHA or ticket text', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(new Response(null, { status: 422 }))
  vi.stubGlobal('fetch', request)
  await claimOnce(claim, 'mock', sha, '123')
  const [url, options] = request.mock.calls[0]!
  expect(url).toBe(
    'https://api.github.com/repos/pedromagalhaes/ai-delivery-sandbox/contents/' + claim,
  )
  expect(options).toMatchObject({ method: 'PUT', redirect: 'error' })
  const body = JSON.parse(String(options?.body))
  expect(body.branch).toBe('run-log')
  expect(body.sha).toBeUndefined()
  expect(JSON.parse(Buffer.from(body.content, 'base64').toString())).toEqual({
    baseSha: sha,
    runId: '123',
  })
  await expect(claimOnce(claim, 'mock', sha, '123')).rejects.toThrow('422')
  await expect(claimOnce('../other', 'mock', sha, '123')).rejects.toThrow('Invalid claim')
  expect(request).toHaveBeenCalledTimes(2)
})

it('discards model text and rejects invalid or incomplete results', () => {
  const cli = JSON.stringify({
    subtype: 'success',
    is_error: false,
    result: 'private',
    total_cost_usd: 0.03,
  })
  const result = JSON.stringify({ decision: 'implement', summary: 'private' })
  expect(publicResult(result, cli)).toEqual({
    decision: 'implement',
    costUsd: 0.03,
    turns: null,
    durationMs: null,
  })
  expect(() => publicResult('{}', cli)).toThrow('No successful agent result')
  expect(() => publicResult(result, '{"is_error":true}')).toThrow('No successful agent result')
  expect(() => publicResult('{"decision":["implement"]}', cli)).toThrow(
    'No successful agent result',
  )
})

it.each(['nau-web', 'nau-lib-core', 'nau-lib-ui'])(
  'publishes only with all required checks for %s',
  (target) => {
    const plan = targetPlan(target)
    const steps = Object.fromEntries(plan.checks.map((name) => [name, 'success']))
    const report = (level: string, decision = 'implement', job = 'success') =>
      deliveryReport(target, decision, level, steps, job)
    expect(report('R0').outcome).toBe('pr')
    expect(report('R1').checks.map((c) => c.name)).toEqual(plan.checks)
    expect(report('R2').outcome).toBe('pr_draft')
    expect(report('R3').outcome).toBe('blocked')
    expect(report('').outcome).toBe('failed')
    expect(report('R1', 'implement', 'cancelled').outcome).toBe('failed')
    expect(report('', 'out_of_scope').outcome).toBe('out_of_scope')
    expect(report('', 'needs_info').outcome).toBe('needs_info')
    expect(() => report('R4')).toThrow('Invalid gate verdict')
    delete steps[plan.checks.at(-1)!]
    expect(report('R1').outcome).toBe('failed')
  },
)

it('keeps App access separate from model execution and patch checks', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/jira-delivery.yml', import.meta.url),
    'utf8',
  )
  const agent = workflow.slice(workflow.indexOf('\n  agent:'), workflow.indexOf('\n  gate:'))
  const checks = workflow.slice(workflow.indexOf('\n  gate:'), workflow.indexOf('\n  publish:'))
  expect(workflow).toContain('default: access')
  expect(workflow).not.toContain('permission-issues:')
  expect(agent).toContain("inputs.mode == 'deliver' && github.run_attempt == 1")
  expect(agent).not.toContain('AI_AGENT_APP_PRIVATE_KEY')
  expect(agent).toContain('agent-output/changes.patch')
  expect(checks).not.toContain('secrets.')
  expect(checks).toContain('git write-tree')
  expect(checks).toContain('git restore --source=')
  expect(workflow.match(/artifact-ids:/g)).toHaveLength(3)
  expect(workflow.match(/persist-credentials: false/g)).toHaveLength(10)
  const publisher = readFileSync(new URL('../publish-jira.sh', import.meta.url), 'utf8')
  expect(publisher).not.toMatch(/--force|gh issue|gh pr merge/)
  expect(publisher).toContain('CHECKED_TREE')
})

it('limits each installation token to its operation', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/jira-delivery.yml', import.meta.url),
    'utf8',
  )
  const steps = workflow
    .split('      - id: ')
    .filter((step) => step.split('\n      - ')[0]!.includes('actions/create-github-app-token@'))
  expect(steps.map((step) => step.split('\n')[0])).toEqual(['app', 'claim', 'log', 'target'])
  const [access, claim, log, target] = steps as [string, string, string, string]
  expect(access).toContain('permission-contents: read')
  expect(access).toContain('permission-pull-requests: read')
  expect(access).not.toContain(': write')
  expect(claim).toContain("if: inputs.mode == 'deliver'")
  for (const step of [claim, log]) {
    expect(step).toContain('repositories: ${{ github.event.repository.name }}\n')
    expect(step).toContain('permission-contents: write')
    expect(step).not.toContain('permission-pull-requests:')
  }
  expect(target).toContain("if: startsWith(steps.report.outputs.outcome, 'pr')")
  expect(target).toContain('repositories: ${{ needs.access.outputs.target }}\n')
  expect(target).toContain('permission-pull-requests: write')
  expect(
    [...workflow.matchAll(/GH_TOKEN: .*steps\.(\w+)\.outputs/g)].map((match) => match[1]),
  ).toEqual(['app', 'claim', 'log', 'target', 'log'])
})

it('requires a separate Codex authorization for the same single-use claim', () => {
  const approve = (value: string, agent: string) =>
    authorize(ticket, change, 'reviewer', 'nau-web', '123', value, now, agent)
  expect(() => approve(claudeApproval, 'codex')).toThrow('approval mismatch')
  expect(() => approve(enabled, 'claude-code')).toThrow('approval mismatch')
  expect(approve(claudeApproval, 'claude-code').prompt).toContain('.agent/result.json')
  const delivery = approve(enabled, 'codex')
  expect(delivery.claim).toBe(claim)
  expect(delivery.prompt).toContain('nau list')
  expect(delivery.prompt).not.toContain('.agent/result.json')
})

it('records only a bounded reason on refusals and rejects conflicting approvals', () => {
  const cli = '{"is_error":false,"subtype":"success"}'
  const result = (scopeReason: unknown, decision = 'out_of_scope') =>
    publicResult(JSON.stringify({ decision, scopeReason, summary: 'private' }), cli)
  for (const reason of [
    'wrong_repository',
    'policy_conflict',
    undefined,
    'none',
    'private\ntext',
    ['deployment'],
    { code: 'dependency' },
  ]) {
    expect(result(reason)).toEqual({
      decision: 'out_of_scope',
      scopeReason:
        reason === 'wrong_repository' || reason === 'policy_conflict' ? reason : 'unspecified',
      turns: null,
      costUsd: null,
      durationMs: null,
    })
  }
  expect(result('none', 'needs_info')).not.toHaveProperty('scopeReason')
  for (const reason of [
    'policy_required_check',
    'policy_test_integrity',
    'policy_repository_rule',
    'type_contract',
    'locale_contract',
    'component_api',
    'test_contract',
  ]) {
    expect(result(reason)).toEqual({
      decision: 'out_of_scope',
      scopeReason: reason,
      turns: null,
      costUsd: null,
      durationMs: null,
    })
  }
  expect(() => result('deployment', 'implement')).toThrow('No successful agent result')
})

it('publishes only a bounded clarification code and metrics for needs_info', () => {
  const result = (needsInfoReason: unknown, decision = 'needs_info') =>
    publicResult(
      JSON.stringify({
        decision,
        needsInfoReason,
        questions: ['private question'],
        summary: 'private',
        notes: ['private'],
      }),
      '{"is_error":false,"subtype":"success"}',
    )
  for (const reason of [
    'missing_criteria',
    'conflicting_criteria',
    'ambiguous_target',
    'coverage_unclear',
    'test_change_required',
  ]) {
    expect(result(reason)).toEqual({
      decision: 'needs_info',
      needsInfoReason: reason,
      turns: null,
      costUsd: null,
      durationMs: null,
    })
  }
  for (const reason of [
    undefined,
    'none',
    'private\ntext',
    'policy_conflict',
    ['coverage_unclear'],
    { code: 'private' },
  ])
    expect(result(reason)).toEqual({
      decision: 'needs_info',
      needsInfoReason: 'unspecified',
      turns: null,
      costUsd: null,
      durationMs: null,
    })
  for (const decision of ['implement', 'out_of_scope'])
    expect(() => result('missing_criteria', decision)).toThrow('No successful agent result')
})

it('exposes the read-only workflow token only to revision and baseline lookups', () => {
  const workflow = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  expect(workflow).toContain('permissions:\n  contents: read\n\n')
  expect(workflow.match(/permissions:/g)).toHaveLength(2)
  expect(workflow.slice(workflow.indexOf('  access:'), workflow.indexOf('\n  agent:'))).toContain(
    'permissions:\n      contents: read\n      actions: read\n    timeout-minutes:',
  )
  expect(workflow.match(/actions: read/g)).toHaveLength(1)
  const steps = workflow.split('\n      - ').filter((step) => step.includes('github.token'))
  expect(steps.map((step) => step.match(/jira-delivery-cli\.ts (\w+)/)?.[1])).toEqual([
    'pin',
    'claim',
    'prepare',
    'recheck',
  ])
  for (const step of steps) expect(step).toContain('          GITHUB_TOKEN: ${{ github.token }}')
  expect(readFileSync('scripts/run-agent.sh', 'utf8')).not.toMatch(/GITHUB_TOKEN|GH_TOKEN/)
})

const binding = { runId: '12345', baseSha: sha, approval: enabled, revision: ticket.updated }
const minute = 60_000
const reserved = Date.parse(ticket.updated) + 5 * minute
const receipt = reservationReceipt(binding, reserved)

it('keeps the start window short and permits completion only for a timely reservation', () => {
  const start = Date.parse(ticket.updated)
  const check = (time: number) =>
    authorize(ticket, change, 'reviewer', 'nau-web', '123', enabled, time)
  expect(check(start + 15 * minute).claim).toBe(claim)
  expect(() => check(start + 15 * minute + 1)).toThrow('Stale Jira transition')
  const finish = reserved + 30 * minute
  expect(check(publicationTime(receipt, binding, finish)).claim).toBe(claim)
  expect(() => publicationTime(receipt, binding, finish + 1)).toThrow('expired')
  expect(() => publicationTime(receipt, binding, reserved - 1)).toThrow('expired')
  const late = reservationReceipt(binding, start + 16 * minute)
  expect(() => check(publicationTime(late, binding, finish))).toThrow('Stale Jira transition')
  expect(receipt).not.toContain('Private')
})

it.each([
  { runId: '12346' },
  { baseSha: 'b'.repeat(40) },
  { approval: claudeApproval },
  { approval: 'NAU-4:124:nau-web:codex' },
  { approval: 'NAU-4:123:nau-lib-ui:codex' },
  { revision: '2026-12-21T11:01:00Z' },
])('rejects a reservation from another run or revision %j', (override) => {
  expect(() => publicationTime(receipt, { ...binding, ...override }, reserved)).toThrow('mismatch')
})

it.each(['', 'null', '{}', 'invalid', receipt.replace(String(reserved), 'null')])(
  'rejects invalid reservation %s',
  (bad) => {
    expect(() => publicationTime(bad, binding, reserved)).toThrow('Invalid delivery reservation')
  },
)

it('rejects changed Jira data even within the publication window', () => {
  const time = publicationTime(receipt, binding, reserved + 20 * minute)
  const check = (issue: typeof ticket, event: typeof change) =>
    authorize(issue, event, 'reviewer', 'nau-web', '123', enabled, time)
  expect(() => check({ ...ticket, status: 'To Do' }, change)).toThrow('current revision')
  expect(() => check({ ...ticket, updated: '2026-12-21T11:01:00Z' }, change)).toThrow(
    'current revision',
  )
  expect(() => check(ticket, { ...change, actor: 'other' })).toThrow('Unapproved')
  expect(() => check(ticket, { ...change, id: '124' })).toThrow('approval mismatch')
})

it('passes the reservation directly from access to the final recheck only', () => {
  const workflow = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  expect(workflow).toContain('reservation: ${{ steps.reserve.outputs.reservation }}')
  expect(workflow.match(/RESERVATION:/g)).toHaveLength(1)
  expect(workflow).toContain(
    'RESERVATION: ${{ needs.access.outputs.reservation }}\n        run: node pipeline/scripts/jira-delivery-cli.ts recheck',
  )
})

it('records only the blocking stage and validated rule codes', () => {
  const rules = '["unlisted_path"]'
  expect(blockDiagnostic('blocked', rules, '')).toEqual({
    blockedPhase: 'preflight',
    blockedRules: ['unlisted_path'],
  })
  expect(blockDiagnostic('blocked', '[]', rules)).toEqual({
    blockedPhase: 'gate',
    blockedRules: ['unlisted_path'],
  })
  expect(blockDiagnostic('pr', rules)).toEqual({})
  expect(() => blockDiagnostic('blocked', rules, rules)).toThrow('Inconsistent R3 verdicts')
})
it.each([
  '',
  '[]',
  'null',
  'private path',
  '["private path"]',
  '["unlisted_path","unlisted_path"]',
  '[["protected_line"]]',
])('rejects missing or untrusted rule data', (value) => {
  expect(() => blockDiagnostic('blocked', value)).toThrow(/^Invalid R3 rules$/)
})
