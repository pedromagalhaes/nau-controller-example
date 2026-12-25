import { referenceCli } from './reference-cli.ts'
import { manualQA } from '../manual-qa.ts'
import { spawnSync } from 'node:child_process'
import { SyncFailure, syncDiagnostic } from '../sync-diagnostic.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { platform } from '../platform.ts'
import { checkJiraAccount, syncJira } from '../jira-sync.ts'
import { readFileSync } from 'node:fs'

const opts = {
  key: 'NAU-7',
  run: '123',
  cloud: '00000000-0000-0000-0000-000000000000',
  authorization: 'mock',
  approver: 'owner',
  bot: 'sync',
  apply: true,
  confirmation: 'NAU-7:123-1:deployed',
}
const repo = platform.organisation + '/nau-web'
const sha = 'a'.repeat(40)
const record = {
  ticket: opts.key,
  targetRepo: 'nau-web',
  source: 'jira',
  outcome: 'pr',
  prNumber: 1,
  prUrl: 'https://github.com/' + repo + '/pull/1',
  runUrl: 'https://github.com/' + platform.repository + '/actions/runs/123',
}
const pr = {
  number: 1,
  html_url: record.prUrl,
  user: { login: platform.appSlug + '[bot]' },
  head: { ref: 'ai/jira-NAU-7-55', repo: { full_name: repo } },
  base: { ref: 'main', repo: { full_name: repo } },
  merged: true,
  state: 'closed',
  merged_at: '2026-01-01T10:00:00Z',
  merge_commit_sha: sha,
}
const deployment = {
  id: 1,
  sha,
  ref: 'main',
  environment: 'github-pages',
  performed_via_github_app: { slug: 'github-actions' },
  created_at: pr.merged_at,
}
const job = {
  run_id: 2,
  id: 3,
  head_sha: sha,
  head_branch: 'main',
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://github.com/' + repo + '/actions/runs/2/job/3',
}
const status = {
  environment: deployment.environment,
  created_at: pr.merged_at,
  state: 'success',
  log_url: job.html_url,
}
const approved = {
  id: '55',
  author: { accountId: 'owner' },
  items: [{ fieldId: 'status', fromString: 'To Do', toString: 'Ready for AI' }],
}
const transition = {
  id: '22',
  to: { name: 'Ready for QA', statusCategory: { key: 'indeterminate' } },
  isGlobal: false,
  isAvailable: true,
}
const ticket = {
  key: opts.key,
  names: { customfield_1: 'Target repository' },
  fields: {
    project: { key: 'NAU' },
    summary: 'PRIVATE',
    description: 'PRIVATE\nAcceptance criteria:\nFilter PRIVATE\nKeyboard',
    customfield_1: { value: 'nau-web' },
    updated: pr.merged_at,
    status: { name: 'Ready for AI' },
  },
}
const original = structuredClone(platform.workflow)
afterEach(() => {
  Object.assign(platform.workflow, structuredClone(original))
  vi.unstubAllGlobals()
})

function setup() {
  platform.workflow.profile = 'automated'
  const history = [approved]
  const fixture = {
    history,
    issue: structuredClone(ticket),
    claim: { runId: '123' },
    writer: 'sync',
    transitions: [transition],
    comments: [] as unknown[],
    change: false,
    failed: false,
    closed: false,
    stop: false,
    postStatus: 204,
    reflectPost: false,
    manualHead: sha,
    tree: sha,
  }
  const writes: { url: string; data: string }[] = []
  let reads = 0
  const fetchMock = vi.fn<typeof fetch>(async (url, options) => {
    const u = new URL(String(url))
    if (options?.redirect !== 'error') throw Error('redirect')
    if (u.host === 'api.github.com') {
      if (options.headers && new Headers(options.headers).has('Authorization'))
        throw Error('credential leak')
      if (u.pathname.includes('/approvals/')) return Response.json(fixture.claim)
      if (u.pathname.includes('/contents/manual-qa/'))
        return Response.json({
          ...record,
          manualChange: manualQA.id,
          manualHead: fixture.manualHead,
          manualTree: sha,
          model: null,
          turns: 0,
          costUsd: 0,
          risk: 'R0',
        })
      if (u.pathname.endsWith('/git/commits/' + sha))
        return Response.json({ sha, tree: { sha: fixture.tree } })
      if (u.pathname.includes('/contents/'))
        return Response.json(
          fixture.stop ? { ...record, outcome: 'blocked', prNumber: null, prUrl: null } : record,
        )
      if (u.pathname.endsWith('/pulls/1'))
        return Response.json({
          ...pr,
          head: { ...pr.head, sha },
          merged_by: { login: platform.operator },
          merged: !fixture.closed,
        })
      if (u.pathname.endsWith('/deployments')) return Response.json([deployment])
      if (u.pathname.endsWith('/statuses')) return Response.json(fixture.failed ? [] : [status])
      if (u.pathname.endsWith('/jobs/3')) return Response.json(job)
    }
    if (u.host !== 'api.atlassian.com') throw Error('unexpected destination')
    if (options.method === 'POST') {
      writes.push({ url: u.pathname, data: String(options.body) })
      if (fixture.reflectPost)
        fixture.comments.push({
          body: JSON.parse(String(options.body)).body,
          author: { accountId: 'sync' },
        })
      return new Response(null, { status: fixture.postStatus })
    }
    if (u.pathname.endsWith('/rest/api/3/myself'))
      return Response.json({ accountId: fixture.writer })
    if (u.pathname.endsWith('/changelog'))
      return Response.json({ total: history.length, startAt: 0, values: history })
    if (u.pathname.endsWith('/transitions'))
      return Response.json({ transitions: fixture.transitions })
    if (u.pathname.endsWith('/comment'))
      return Response.json({
        comments: fixture.comments,
        total: fixture.comments.length,
        startAt: 0,
      })
    if (u.pathname.endsWith('/issue/NAU-7')) {
      reads++
      const current = structuredClone(fixture.issue)
      if (fixture.change && reads > 1) current.fields.summary = 'updated'
      return Response.json(current)
    }
    throw Error('unexpected path')
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fixture, writes, fetchMock }
}
it('previews without writes and keeps ticket text out of evidence', async () => {
  const { writes } = setup()
  platform.workflow.profile = 'advisory'
  const preview = await syncJira({ ...opts, apply: false })
  expect(preview.applied).toBe(false)
  expect(preview.lines.join(' ')).toContain('Apply filters')
  expect(preview.lines.join(' ')).toContain('Shift+Tab')
  expect(JSON.stringify(preview)).not.toContain('PRIVATE')
  await expect(syncJira(opts)).rejects.toThrow('not authorised')
  expect(writes).toEqual([])
})
it('combines transition and comment after a verified review, with no second write', async () => {
  const { fixture, writes } = setup()
  fixture.history.push({
    id: '56',
    author: { accountId: 'sync' },
    items: [{ fieldId: 'status', fromString: 'Ready for AI', toString: 'In Review' }],
  })
  fixture.issue.fields.status.name = 'In Review'
  expect((await syncJira(opts)).applied).toBe(true)
  expect(writes[0]?.url).toMatch(/\/issue\/NAU-7\/transitions$/)
  const data = JSON.parse(writes[0]!.data)
  expect(data.transition).toEqual({ id: '22' })
  expect(writes[0]!.data).not.toContain('PRIVATE')
  fixture.comments.push({ ...data.update.comment[0].add, author: { accountId: 'sync' } })
  fixture.issue.fields.status.name = 'Ready for QA'
  fixture.history.push({
    id: '57',
    author: { accountId: 'sync' },
    items: [{ fieldId: 'status', fromString: 'In Review', toString: 'Ready for QA' }],
  })
  expect((await syncJira(opts)).applied).toBe(false)
  expect(writes).toHaveLength(1)
})
it('assisted posts only a localised checklist without optional evidence', async () => {
  const { fixture, writes } = setup()
  fixture.issue.fields.description = 'Mobile PRIVATE'
  fixture.postStatus = 201
  platform.workflow.profile = 'assisted'
  Object.assign(platform.workflow.qa, { language: 'pt-PT', includeEvidence: false })
  await syncJira(opts)
  expect(writes[0]?.url).toMatch(/\/comment$/)
  expect(writes[0]?.data).toContain('ecrã estreito')
  expect(writes[0]?.data).not.toMatch(/PRIVATE|https|transition/)
})
it.each([
  { writer: 'owner' },
  { claim: { runId: '99' } },
  { closed: true },
  { failed: true },
  { change: true },
  { transitions: [transition, transition] },
  { transitions: [{ ...transition, isGlobal: true }] },
  { transitions: [] },
  { transitions: [{ ...transition, to: { ...transition.to, statusCategory: { key: 'done' } } }] },
])('rejects unsafe delivery %#', async (patch) => {
  const { fixture, writes } = setup()
  Object.assign(fixture, patch)
  await expect(syncJira(opts)).rejects.toThrow(
    /Unexpected Jira writer|Unbound delivery|Delivery mismatch|not authorised|Delivery changed|Unsafe or ambiguous transition/,
  )
  expect(writes).toHaveLength(0)
})
it('rejects changes to the approved scope', async () => {
  const { fixture, writes } = setup()
  fixture.history.push({ ...approved, items: [{ ...approved.items[0]!, fieldId: 'description' }] })
  await expect(syncJira(opts)).rejects.toThrow('revision')
  expect(writes).toHaveLength(0)
})
it('never promotes a blocked delivery to QA', async () => {
  const { fixture, writes } = setup()
  fixture.stop = true
  fixture.postStatus = 201
  const r = await syncJira({ ...opts, confirmation: 'NAU-7:123-1:blocked' })
  expect(r.lines.join(' ')).not.toMatch(/QA|Criterion/)
  expect(writes[0]?.url).toMatch(/\/comment$/)
})
it('does not retry a rejected write', async () => {
  const { fixture, writes } = setup()
  fixture.postStatus = 403
  await expect(syncJira(opts)).rejects.toThrow('HTTP 403')
  expect(writes).toHaveLength(1)
})
it('isolates the owner dispatch from the agent', () => {
  const workflow = readFileSync('.github/workflows/jira-sync.yml', 'utf8')
  expect(workflow).toContain('github.actor == github.repository_owner')
  expect(workflow).toContain('default: preview')
  expect(workflow).toContain('environment: jira-sync')
  expect(workflow).not.toMatch(/contents: write|JIRA_API_TOKEN|OPENAI|run-agent|pull_request/)
})

function demoSetup() {
  platform.workflow.profile = 'assisted'
  const fields = {
    project: { key: 'NAU' },
    creator: { accountId: opts.approver },
    status: { name: 'To Do' },
    summary: 'Jira sync connection test',
    updated: '2026-01-01T10:00:00Z',
  }
  const demo = {
    fields,
    bot: opts.bot,
    comments: [] as unknown[],
    writes: [] as string[],
    changed: false,
  }
  let reads = 0
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (url, init) => {
      const u = new URL(String(url))
      if (u.host !== 'api.atlassian.com' || init?.redirect !== 'error')
        throw Error('Unsafe request')
      if (u.pathname.endsWith('/rest/api/3/myself')) return Response.json({ accountId: demo.bot })
      if (u.pathname.endsWith('/issue/' + opts.key)) {
        if (reads++ && demo.changed) fields.updated = '2026-01-01T10:01:00Z'
        return Response.json({ key: opts.key, fields })
      }
      if (!u.pathname.endsWith('/issue/' + opts.key + '/comment')) throw Error('Wrong endpoint')
      if (init.method === 'POST') {
        demo.writes.push(String(init.body))
        demo.comments.push({ ...JSON.parse(String(init.body)), author: { accountId: opts.bot } })
        return new Response(null, { status: 201 })
      }
      return Response.json({ startAt: 0, total: demo.comments.length, comments: demo.comments })
    }),
  )
  return demo
}
const demoOptions = { ...opts, confirmation: opts.key + ':test-comment' }
it('checks identity without writes, then verifies one fixed comment and suppresses duplicates', async () => {
  const demo = demoSetup()
  expect(await checkJiraAccount(demoOptions, false)).toEqual({
    accountVerified: true,
    commentVerified: false,
    posted: false,
  })
  expect(demo.writes).toHaveLength(0)
  expect(await checkJiraAccount(demoOptions, true)).toEqual({
    accountVerified: true,
    commentVerified: true,
    posted: true,
  })
  expect((await checkJiraAccount(demoOptions, true)).posted).toBe(false)
  expect(demo.writes).toHaveLength(1)
  expect(demo.writes[0]).toContain('No delivery was started.')
})
it('refuses a real issue, another creator, another writer, concurrent edits or existing discussion', async () => {
  const demo = demoSetup()
  demo.fields.summary = 'Normal ticket'
  await expect(checkJiraAccount(demoOptions, true)).rejects.toThrow('Unexpected demo issue')
  demo.fields.summary = 'Jira sync connection test'
  demo.fields.creator.accountId = 'other'
  await expect(checkJiraAccount(demoOptions, true)).rejects.toThrow('Unexpected demo issue')
  demo.fields.creator.accountId = opts.approver
  demo.bot = 'other'
  await expect(checkJiraAccount(demoOptions, true)).rejects.toThrow('Unexpected Jira writer')
  demo.bot = opts.bot
  demo.comments.push({ author: { accountId: 'other' } })
  await expect(checkJiraAccount(demoOptions, true)).rejects.toThrow('Unexpected demo comments')
  expect(demo.writes).toHaveLength(0)
})
it('checks for edits immediately before posting', async () => {
  const demo = demoSetup()
  demo.changed = true
  await expect(checkJiraAccount(demoOptions, true)).rejects.toThrow('Demo changed')
  expect(demo.writes).toHaveLength(0)
})
it('requires explicit confirmation and assisted mode even for a test', async () => {
  const demo = demoSetup()
  await expect(checkJiraAccount(opts, true)).rejects.toThrow('Test not authorised')
  platform.workflow.profile = 'advisory'
  await expect(checkJiraAccount(demoOptions, true)).rejects.toThrow('Test not authorised')
  expect(demo.writes).toHaveLength(0)
})

it.each([
  [0, 'identity', 401, 'authentication'],
  [1, 'issue_read', 404, 'not_found'],
  [2, 'comments_read', 429, 'rate_limit'],
  [3, 'issue_recheck', 503, 'upstream'],
  [4, 'comment_post', 403, 'permission'],
  [5, 'comment_verify', 500, 'upstream'],
] as const)(
  'reports only the failed step and HTTP classification at call %i',
  async (index, stage, httpStatus, category) => {
    const demo = demoSetup()
    const original = fetch
    let calls = 0
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      if (calls++ === index)
        return new Response('PRIVATE response', {
          status: httpStatus,
          headers: { 'X-Private': 'PRIVATE' },
        })
      return original(url, init)
    })
    const result = await checkJiraAccount(demoOptions, true).catch(syncDiagnostic)
    expect(result).toEqual({ stage, httpStatus, category })
    expect(calls).toBe(index + 1)
    expect(demo.writes).toHaveLength(index === 5 ? 1 : 0)
  },
)

it('distinguishes an unexpected actor from authentication failure', async () => {
  const demo = demoSetup()
  demo.bot = 'PRIVATE'
  expect(await checkJiraAccount(demoOptions, true).catch(syncDiagnostic)).toEqual({
    stage: 'identity',
    httpStatus: 200,
    category: 'identity_mismatch',
  })
  expect(demo.writes).toEqual([])
})

it('separates invalid JSON from connection failures without copying data', async () => {
  demoSetup()
  const stub = vi.mocked(fetch)
  stub.mockResolvedValueOnce(new Response('PRIVATE invalid JSON'))
  stub.mockRejectedValueOnce(new TypeError('PRIVATE transport details'))
  stub.mockRejectedValueOnce(new DOMException('PRIVATE timeout', 'TimeoutError'))
  for (const [category, httpStatus] of [
    ['invalid_response', 200],
    ['network', null],
    ['timeout', null],
  ]) {
    expect(await checkJiraAccount(demoOptions, false).catch(syncDiagnostic)).toEqual({
      stage: 'identity',
      category,
      httpStatus,
    })
  }
})

it('rejects arbitrary error fields and ignores exception messages', () => {
  const fallback = { stage: 'sync', category: 'unexpected', httpStatus: null }
  expect(
    syncDiagnostic(
      Object.assign(new Error('PRIVATE'), {
        stage: 'identity',
        category: 'authentication',
        httpStatus: 401,
      }),
    ),
  ).toEqual(fallback)
  const error = new SyncFailure('identity', 'authentication', 'PRIVATE', 999999)
  expect(syncDiagnostic(error)).toEqual({
    stage: 'identity',
    category: 'authentication',
    httpStatus: null,
  })
  expect(syncDiagnostic(Object.assign(error, { category: 'PRIVATE' }))).toEqual(fallback)
})

it('emits one sanitised JSON line on CLI failure with no stack or ticket data', () => {
  const mock = 'globalThis.fetch=async()=>new Response("PRIVATE",{status:401})'
  const result = spawnSync(
    process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(mock), referenceCli('jira-sync')],
    {
      encoding: 'utf8',
      env: {
        GITHUB_REPOSITORY: platform.repository,
        GITHUB_ACTOR: platform.operator,
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_REF: 'refs/heads/' + platform.defaultBranch,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        SYNC_MODE: 'check-account',
        JIRA_KEY: opts.key,
        JIRA_CLOUD_ID: opts.cloud,
        JIRA_APPROVER_ID: 'owner',
        JIRA_SYNC_ACCOUNT_ID: 'PRIVATE',
        JIRA_SYNC_EMAIL: 'PRIVATE',
        JIRA_SYNC_TOKEN: 'PRIVATE',
      },
    },
  )
  expect(result.status).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr.trim()).toBe(
    JSON.stringify({ stage: 'identity', category: 'authentication', httpStatus: 401 }),
  )
})

const statusIds = { fromId: '10003', toId: '10006' }
it('checks the demo by ID across translations and posts only once', async () => {
  const demo = demoSetup()
  Object.assign(platform.workflow.approval, statusIds)
  Object.assign(demo.fields.status, { name: 'Por fazer', id: '10003' })
  expect((await checkJiraAccount(demoOptions, true)).posted).toBe(true)
  expect((await checkJiraAccount(demoOptions, true)).posted).toBe(false)
  expect(demo.writes).toHaveLength(1)
})
it.each([undefined, '10006', 10003])(
  'refuses a matching demo name with invalid ID %s',
  async (id) => {
    const demo = demoSetup()
    Object.assign(platform.workflow.approval, statusIds)
    Object.assign(demo.fields.status, { id })
    await expect(checkJiraAccount(demoOptions, true)).rejects.toMatchObject({
      stage: 'issue_read',
      category: 'status_mismatch',
    })
    expect(demo.writes).toHaveLength(0)
  },
)
it('verifies approval by both history IDs before synchronizing', async () => {
  const { fixture, writes } = setup()
  Object.assign(platform.workflow.approval, statusIds)
  fixture.history[0] = structuredClone(approved)
  const item = fixture.history[0]!.items[0]!
  Object.assign(item, { from: '10003', to: '10006', fromString: 'Por fazer', toString: 'Aprovado' })
  Object.assign(fixture.issue.fields.status, { id: '10006', name: 'Aprovado' })
  expect((await syncJira({ ...opts, apply: false })).applied).toBe(false)
  Object.assign(item, { from: '10004', fromString: 'To Do' })
  await expect(syncJira(opts)).rejects.toThrow('revision')
  expect(writes).toHaveLength(0)
})

it.each(['10006', 10006, undefined])(
  'blocks unsafe automatic destination ID %s before writing',
  async (id) => {
    const { fixture, writes } = setup()
    Object.assign(platform.workflow.approval, statusIds)
    fixture.history[0] = structuredClone(approved)
    Object.assign(fixture.history[0]!.items[0]!, { from: '10003', to: '10006' })
    Object.assign(fixture.issue.fields.status, { id: '10006' })
    fixture.transitions[0] = structuredClone(transition)
    Object.assign(fixture.transitions[0]!.to, { id })
    await expect(syncJira(opts)).rejects.toThrow('Unsafe or ambiguous transition')
    expect(writes).toHaveLength(0)
  },
)

const manualOptions = { ...opts, run: 'manual-qa/123' }
function setupManual() {
  const state = setup()
  platform.workflow.profile = 'assisted'
  const issue = state.fixture.issue
  Object.assign(issue.names, { customfield_2: 'Request type' })
  Object.assign(issue.fields, {
    summary: manualQA.title,
    description: [manualQA.description, 'Acceptance criteria:', ...manualQA.criteria].join('\n'),
    customfield_2: { value: 'Content update' },
  })
  state.fixture.reflectPost = true
  state.fixture.postStatus = 201
  return state
}
it('previews and posts a single manual QA checklist only after deployment', async () => {
  const { fixture, writes } = setupManual()
  const preview = await syncJira({ ...manualOptions, apply: false })
  expect(preview).toMatchObject({
    event: '123-1:deployed',
    transition: null,
    comment: true,
    applied: false,
  })
  expect(writes).toHaveLength(0)
  expect((await syncJira(manualOptions)).applied).toBe(true)
  expect(writes[0]!.url).toMatch(/\/comment$/)
  for (const edit of manualQA.edits) expect(writes[0]!.data).toContain(edit.after)
  expect(fixture.comments).toHaveLength(1)
  expect((await syncJira(manualOptions)).applied).toBe(false)
  expect(writes).toHaveLength(1)
})
it.each([
  { manualHead: 'b'.repeat(40) },
  { tree: 'b'.repeat(40) },
  { failed: true },
  { closed: true },
  { claim: { runId: '321' } },
])('rejects unverified manual evidence %#', async (patch) => {
  const { fixture, writes } = setupManual()
  Object.assign(fixture, patch)
  await expect(syncJira(manualOptions)).rejects.toMatchObject({
    stage: expect.stringMatching(/^(claim|evidence)$/),
  })
  expect(writes).toHaveLength(0)
})
it('never promotes manual QA to a status transition', async () => {
  const { writes } = setupManual()
  platform.workflow.profile = 'automated'
  await expect(syncJira(manualOptions)).rejects.toThrow('verified deployment')
  expect(writes).toHaveLength(0)
})

it('reports missing readback without retrying a manual QA post', async () => {
  const { fixture, writes } = setupManual()
  fixture.reflectPost = false
  await expect(syncJira(manualOptions)).rejects.toMatchObject({
    stage: 'comment_verify',
    category: 'comment_mismatch',
  })
  expect(writes).toHaveLength(1)
})
