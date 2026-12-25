// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { evaluate, type FileChange, type Policy } from '../gate.ts'
import { deliveryReport } from '../jira-delivery.ts'
import {
  isTarget,
  resolveTarget,
  targetPlan,
  targetPolicy,
  verifyTargetRevision,
} from '../targets.ts'

const shared = JSON.parse(
  readFileSync(new URL('../../policy/policy.json', import.meta.url), 'utf8'),
) as Policy
const sha = 'a'.repeat(40)
const ref = { ref: 'refs/heads/main', object: { type: 'commit', sha } }
const change = (path: string, extra: Partial<FileChange> = {}): FileChange => ({
  path,
  status: 'M',
  added: 1,
  deleted: 1,
  addedLines: ['updated'],
  ...extra,
})

it('classifies the NAU-6 component and new regression test as R1 without granting extra access', () => {
  const policy = targetPolicy('nau-web', shared)
  const edits = [
    change('src/components/RunFilters.vue', { addedLines: ['searchInput.value?.focus()'] }),
    change('src/components/__tests__/RunFilters.spec.ts', {
      status: 'A',
      deleted: 0,
      addedLines: ['expect(document.activeElement).toBe(input)'],
    }),
  ]
  expect(evaluate(policy, edits).level).toBe('R1')
  expect(evaluate(policy, [...edits, change('src/components/package.json')]).level).toBe('R3')
})

it('routes a repository filter, table column and adjacent tests to draft review without widening paths', () => {
  const policy = targetPolicy('nau-web', shared)
  const edits = [
    change('src/composables/useRunFilters.ts', {
      addedLines: ['return run.targetRepo === selected.value'],
    }),
    change('src/components/RunFilters.vue', { addedLines: ['<select v-model="repository" />'] }),
    change('src/components/RunsTable.vue', {
      addedLines: ['const labels = { ...t.runs.columns, target: t.run.target }'],
    }),
    change('src/pages/RunsPage.vue', {
      addedLines: ['<RunFilters v-model:repository="repository" />'],
    }),
    change('src/components/__tests__/RunsTable.spec.ts', {
      deletedLines: ['expect(labels).toEqual(Object.values(en.runs.columns))'],
      addedLines: ['expect(labels).toEqual(expectedLabelsWithTarget)'],
    }),
    change('src/pages/__tests__/RunsPage.spec.ts', {
      addedLines: ['expect(rowCount(wrapper)).toBe(matches.length)'],
    }),
  ]
  const verdict = evaluate(policy, edits)
  expect(verdict.level).toBe('R2')
  expect(verdict.reasons.filter((reason) => reason.startsWith('R2'))).toEqual([
    'R2: 6 files changed (limit 5)',
  ])
  const checks = Object.fromEntries(targetPlan('nau-web').checks.map((name) => [name, 'success']))
  const report = (level: string, steps = checks) =>
    deliveryReport('nau-web', 'implement', level, steps, 'success').outcome
  expect(report(verdict.level!)).toBe('pr_draft')
  expect(report(verdict.level!, { ...checks, 'test:e2e': 'failure' })).toBe('failed')
  for (const extra of [
    change('src/i18n/types.ts'),
    change('src/data/types.ts'),
    change('nau.config.yml'),
    change('package.json'),
    change('src/components/Remote.vue', { addedLines: ['fetch(url)'] }),
  ]) {
    const blocked = evaluate(policy, [...edits, extra])
    expect(blocked.level).toBe('R3')
    expect(report(blocked.level!)).toBe('blocked')
  }
})

it('counts additions and deletions at the R2 boundary for the web profile', () => {
  const policy = targetPolicy('nau-web', shared)
  const level = (added: number) =>
    evaluate(policy, [
      change('src/components/RunsTable.vue', {
        added,
        deleted: 75,
        addedLines: Array(added).fill('newLabel'),
        deletedLines: Array(75).fill('oldLabel'),
      }),
    ]).level
  expect(level(75)).toBe('R1')
  expect(level(76)).toBe('R2')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each(['nau-web', 'nau-lib-ui', 'nau-lib-core'])(
  'pins only the public main ref of %s',
  async (name) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(ref))
    vi.stubGlobal('fetch', request)
    const plan = await resolveTarget(name, 'mock')
    expect(plan.repository).toBe('pedromagalhaes/' + name)
    expect(plan.sha).toBe(sha)
    expect(request).toHaveBeenCalledWith(
      'https://api.github.com/repos/pedromagalhaes/' + name + '/git/ref/heads/main',
      expect.objectContaining({
        redirect: 'error',
        headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer mock' },
      }),
    )
    const web = name === 'nau-web'
    expect(plan.checks).toEqual([
      'lint',
      'format:check',
      'type-check',
      'test',
      ...(web ? ['build-only', 'test:e2e'] : ['build', 'verify:dist']),
    ])
    expect(plan.baseOnlyPaths).toEqual(web ? ['e2e', 'playwright.config.ts'] : [])
    expect(plan.agentCommands).toEqual(
      plan.checks.filter((c) => c !== 'test:e2e').map((c) => 'pnpm ' + c),
    )
  },
)

it('rejects unknown owners, paths and inherited keys before making requests', async () => {
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  for (const name of [
    '',
    'Not sure',
    'ai-delivery-sandbox',
    'constructor',
    '__proto__',
    'other/nau-web',
    '../nau-web',
    'nau-web\nsha=other',
  ]) {
    expect(isTarget(name)).toBe(false)
    expect(() => targetPlan(name)).toThrow('Unknown target')
    await expect(resolveTarget(name, 'mock')).rejects.toThrow('Unknown target')
  }
  expect(request).not.toHaveBeenCalled()
})

it('does not fall back to a branch on lookup failure or a malformed ref', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ ...ref, ref: 'refs/heads/dev' }))
    .mockResolvedValueOnce(Response.json({ ...ref, object: { type: 'tag', sha } }))
    .mockResolvedValueOnce(
      Response.json({ ...ref, object: { type: 'commit', sha: sha + '\nx=1' } }),
    )
  vi.stubGlobal('fetch', request)
  await expect(resolveTarget('nau-web', 'mock')).rejects.toThrow('Target revision HTTP 404')
  for (let i = 0; i < 3; i++)
    await expect(resolveTarget('nau-web', 'mock')).rejects.toThrow('Invalid target revision')
})

it.each([
  ['nau-web', 'src/i18n/en.json', 'R0'],
  ['nau-web', 'src/i18n/pt.json', 'R0'],
  ['nau-web', 'src/pages/HomePage.vue', 'R1'],
  ['nau-web', 'src/data/stats.ts', 'R3'],
  ['nau-web', 'src/router.ts', 'R3'],
  ['nau-web', 'index.html', 'R3'],
  ['nau-lib-ui', 'src/theme/tokens.css', 'R0'],
  ['nau-lib-ui', 'src/theme/base.css', 'R1'],
  ['nau-lib-ui', 'src/components/BaseButton.vue', 'R1'],
  ['nau-lib-ui', 'src/index.ts', 'R3'],
  ['nau-lib-core', 'src/composables/useCountdown.ts', 'R1'],
  ['nau-lib-core', 'src/utils/links.ts', 'R1'],
  ['nau-lib-core', 'src/fixtures/index.ts', 'R3'],
  ['nau-lib-core', 'src/services/newsletter.ts', 'R3'],
  ['nau-lib-core', 'src/theme/tokens.css', 'R3'],
])('%s classifies %s as %s', (target, path, level) => {
  expect(evaluate(targetPolicy(target, shared), [change(path)]).level).toBe(level)
})

it.each([
  ['nau-web', 'src/pages/Home.vue'],
  ['nau-lib-ui', 'src/components/Nav.vue'],
  ['nau-lib-core', 'src/utils/date.ts'],
])('retains shared protections in %s', (target, path) => {
  const policy = targetPolicy(target, shared)
  for (const protectedPath of [
    'package.json',
    '.github/workflows/check.yml',
    'scripts/check.ts',
    'AGENTS.md',
    'vite.config.ts',
    'pnpm-lock.yaml',
  ]) {
    expect(evaluate(policy, [change(protectedPath)]).level).toBe('R3')
  }
  for (const edit of [
    { mode: '120000' },
    { addedLines: ['fetch(url)'] },
    { oldPath: 'src/index.ts' },
  ]) {
    expect(evaluate(policy, [change(path, edit)]).level).toBe('R3')
  }
  expect(evaluate(policy, [change(path, { added: 150 })]).level).toBe('R2')
  expect(evaluate(policy, [change(path, { addedLines: ['it.skip("test")'] })]).level).toBe('R2')
  expect(policy.contentLinks).toBeUndefined()
  expect(shared.contentLinks).toBeUndefined()
  expect([shared.levels.R0.paths, shared.levels.R1.paths]).toEqual([[], []])
})

it('protects the profile declaration and detects removed JSX and TSX assertions', () => {
  const policy = targetPolicy('nau-web', shared)
  for (const path of ['nau.config.yml', 'src/components/nau.config.yml']) {
    expect(evaluate(policy, [change(path)]).level).toBe('R3')
  }
  for (const path of ['src/components/Tag.test.tsx', 'src/components/Tag.spec.jsx']) {
    expect(
      evaluate(policy, [change(path, { deletedLines: ['expect(value).toBe(true)'] })]).level,
    ).toBe('R2')
  }
})

it('rejects missing read access before making a request', async () => {
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  for (const token of [undefined, '', '  '])
    await expect(resolveTarget('nau-web', token)).rejects.toThrow('Missing target read token')
  expect(request).not.toHaveBeenCalled()
})

it('checks the live commit on every recheck and blocks a moved branch', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(ref))
    .mockResolvedValueOnce(
      Response.json({ ...ref, object: { type: 'commit', sha: 'b'.repeat(40) } }),
    )
  vi.stubGlobal('fetch', request)
  await verifyTargetRevision('nau-web', 'mock', sha)
  await expect(verifyTargetRevision('nau-web', 'mock', sha)).rejects.toThrow('Target branch moved')
  expect(request).toHaveBeenCalledTimes(2)
})

it.each([
  [401, '10', 'Target revision HTTP 401'],
  [403, '10', 'Target revision HTTP 403'],
  [403, '0', 'Target revision HTTP 403 (rate limited)'],
  [429, '10', 'Target revision HTTP 429 (rate limited)'],
] as const)(
  'reports HTTP %i with %s remaining without exposing request or response data',
  async (status, remaining, message) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('private response', {
        status,
        headers: { 'x-ratelimit-remaining': remaining },
      }),
    )
    vi.stubGlobal('fetch', request)
    await expect(resolveTarget('nau-web', 'mock')).rejects.toMatchObject({ message })
    expect(request).toHaveBeenCalledTimes(1)
  },
)
