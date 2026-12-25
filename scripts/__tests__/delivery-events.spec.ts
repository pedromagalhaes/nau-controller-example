import { referenceCli } from './reference-cli.ts'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import { deliveryEvents } from '../delivery-events.ts'
import { observeDelivery } from '../observe-delivery.ts'
import { parsePlatform, platform } from '../platform.ts'
import { eventPlan } from '../workflow-profiles.ts'

const repo = 'pedromagalhaes/nau-web'
const sha = 'a'.repeat(40)
const record = {
  source: 'jira',
  ticket: 'NAU-9',
  targetRepo: 'nau-web',
  runUrl: 'https://github.com/' + platform.repository + '/actions/runs/123',
  outcome: 'pr',
  prNumber: 29,
  prUrl: 'https://github.com/' + repo + '/pull/29',
}
const pr = {
  number: 29,
  html_url: record.prUrl,
  user: { login: 'nau-delivery-agent[bot]' },
  head: { ref: 'ai/jira-NAU-9-10094', repo: { full_name: repo } },
  base: { ref: 'main', repo: { full_name: repo } },
  state: 'closed',
  merged: true,
  merged_at: '2026-01-01T10:00:00Z',
  merge_commit_sha: sha,
}
const deployment = {
  id: 1234,
  sha,
  ref: 'main',
  environment: 'github-pages',
  created_at: '2026-01-01T10:01:00Z',
  performed_via_github_app: { slug: 'github-actions' },
}
const status = {
  state: 'success',
  environment: 'github-pages',
  created_at: '2026-01-01T10:02:00Z',
  log_url: 'https://github.com/' + repo + '/actions/runs/234/job/345',
}
const job = {
  id: 345,
  run_id: 234,
  head_sha: sha,
  head_branch: 'main',
  html_url: status.log_url,
  status: 'completed',
  conclusion: 'success',
}

function mock(...responses: unknown[]) {
  const request = vi.fn<typeof fetch>(async () => {
    if (!responses.length) throw new Error('Unexpected request')
    return Response.json(responses.shift())
  })
  vi.stubGlobal('fetch', request)
  return request
}
afterEach(() => {
  vi.unstubAllGlobals()
})

it('binds stable event IDs to an approved run, omitting private fields', () => {
  const input = {
    ...record,
    description: 'PRIVATE',
    deliveryEvents: ['deployed'],
    outcome: 'pr_draft',
  }
  const events = deliveryEvents('123', input)
  expect(events.map((e) => e.id)).toEqual(['123-1:started', '123-1:pr_created'])
  expect(deliveryEvents('123', input)).toEqual(events)
  expect(JSON.stringify(events)).not.toMatch(/PRIVATE|deployed|In Review/)
  expect(events.every((e) => !e.transitionPlanned && !e.commentPlanned && !e.qaPlanned)).toBe(true)
})
it.each(['blocked', 'failed', 'needs_info', 'out_of_scope'])(
  'stops at blocked for %s',
  async (outcome) => {
    const request = mock({ ...record, outcome, prUrl: null, prNumber: null })
    const result = await observeDelivery('123')
    expect(result.events.map((e) => e.event)).toEqual(['started', 'blocked'])
    expect(request).toHaveBeenCalledTimes(1)
  },
)
it.each([
  { ticket: 'OTHER-1' },
  { targetRepo: 'outside' },
  { runUrl: 'wrong' },
  { prUrl: null },
  { prNumber: 0 },
  { source: 'other' },
  { outcome: 'blocked' },
  { outcome: 'merged' },
])('rejects invalid publication evidence', (patch) => {
  expect(() => deliveryEvents('123', { ...record, ...patch })).toThrow(
    /Invalid delivery identity|Unknown target repository|Missing confirmed pull request|Invalid stopped delivery/,
  )
})
it('requires a verified deployment job before planning QA', async () => {
  const request = mock(record, pr, [deployment], [status], job)
  const { events } = await observeDelivery('123')
  expect(events.map((e) => e.event)).toEqual(['started', 'pr_created', 'merged', 'deployed'])
  expect(events.filter((e) => e.qa).map((e) => e.mappedStatus)).toEqual(['Ready for QA'])
  expect(request).toHaveBeenCalledTimes(5)
  for (const [url, options] of request.mock.calls) {
    expect(String(url)).toMatch(/^https:\/\/api.github.com\/repos\/pedromagalhaes\//)
    expect(options?.redirect).toBe('error')
    expect(options?.method ?? 'GET').toBe('GET')
    expect(options?.headers).toEqual({ Accept: 'application/vnd.github.raw+json' })
  }
})
it('does not trust an unrelated PR or an arbitrary run ID', async () => {
  const request = mock(record, { ...pr, head: { ...pr.head, ref: 'ai/jira-NAU-99-10094' } })
  await expect(observeDelivery('../123')).rejects.toThrow('Invalid delivery run')
  await expect(observeDelivery('123')).rejects.toThrow('mismatch')
  expect(request).toHaveBeenCalledTimes(2)
})
it('distinguishes a closed PR from a merge', async () => {
  mock(record, { ...pr, merged: false })
  expect((await observeDelivery('123')).events.map((e) => e.event)).toEqual([
    'started',
    'pr_created',
  ])
})
it.each([
  { d: { sha: 'b'.repeat(40) } },
  { d: { ref: 'feature' } },
  { d: { environment: 'test' } },
  { d: { performed_via_github_app: null } },
  { s: { state: 'failure' } },
  { s: { log_url: 'https://example.invalid/job' } },
  { s: { created_at: 'invalid' } },
  { j: { head_sha: 'b'.repeat(40) } },
  { j: { conclusion: 'failure' } },
  { j: { head_branch: 'other' } },
])('withholds QA when deployment evidence is incomplete or inconsistent', async ({ d, s, j }) => {
  mock(record, pr, [{ ...deployment, ...d }], [{ ...status, ...s }], { ...job, ...j })
  const { events } = await observeDelivery('123')
  expect(events.at(-1)?.event).toBe('merged')
  expect(events.every((e) => !e.qa)).toBe(true)
})
it('rejects an unregistered deployment target and honours the selected profile', () => {
  const source = readFileSync('scripts/__tests__/fixtures/nau.platform.yml', 'utf8')
  expect(() =>
    parsePlatform(source.replace('nau-web: github-pages', 'outside: github-pages')),
  ).toThrow(/Invalid nau.platform.yml/)
  const { workflow } = parsePlatform(source.replace('advisory', 'automated'))
  expect(eventPlan(workflow, 'pr_created')).toMatchObject({
    transition: 'In Review',
    comment: true,
    qa: null,
  })
})
it('records the final events only after PR publication and before appending the run', () => {
  const workflow = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  const step = workflow.indexOf('jira-delivery-cli.ts events')
  expect(workflow.indexOf('scripts/publish-jira.sh')).toBeGreaterThan(0)
  expect(step).toBeGreaterThan(workflow.indexOf('scripts/publish-jira.sh'))
  expect(step).toBeLessThan(workflow.indexOf('scripts/append-run-log.sh'))
})

it('adds confirmed events to the public record without changing its verdict or leaking metadata to logs', ({
  onTestFinished,
}) => {
  const temp = mkdtempSync(join(tmpdir(), 'delivery-events-'))
  onTestFinished(() => rmSync(temp, { recursive: true, force: true }))
  const file = join(temp, 'run.json')
  const input = {
    ...record,
    prUrl: null,
    prNumber: null,
    outcome: 'blocked',
    risk: 'R3',
    blockedRules: ['unlisted_path'],
  }
  writeFileSync(file, JSON.stringify(input))
  const cli = referenceCli('jira-delivery', 'assisted')
  const log = execFileSync(process.execPath, [cli, 'events'], {
    encoding: 'utf8',
    env: {
      RUNNER_TEMP: temp,
      GITHUB_REPOSITORY: platform.repository,
      GITHUB_ACTOR: platform.operator,
      GITHUB_REF: 'refs/heads/' + platform.defaultBranch,
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_RUN_ID: '123',
      JIRA_KEY: record.ticket,
      AGENT_TARGET: record.targetRepo,
    },
  })
  const installed = parsePlatform(readFileSync(join(cli, '../../nau.platform.yml'), 'utf8'))
  expect(installed.workflow.profile).toBe('assisted')
  const expected = deliveryEvents('123', input).map((entry) => ({
    ...entry,
    profile: 'assisted',
    commentPlanned: entry.event === 'blocked',
    transitionPlanned: false,
  }))
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
    ...input,
    deliveryEvents: expected,
  })
  expect(log).toContain('123-1:blocked')
  expect(log).not.toMatch(/unlisted_path|NAU-9/)
})
