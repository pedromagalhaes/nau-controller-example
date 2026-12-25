import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { repositoryProfile } from '../repository-profile.ts'
import { parsePlatform } from '../platform.ts'
import { ticketPreflight } from '../ticket-preflight.ts'
import { runTool } from '../workspace-tools.ts'

const source = readFileSync('scripts/__tests__/fixtures/client.yml', 'utf8')
const pair = { before: 'a'.repeat(40), after: 'b'.repeat(40) }
const paths = ['src/App.vue']

it('allows only named web layouts selected by the controller', () => {
  expect(
    parsePlatform(source.replace('react/web', 'vue/web@store')).repositories.get('storefront')
      ?.layout,
  ).toBe('store')
  for (const selection of ['vue/web@../store', 'vue/ui@store', 'vue/web@', 'vue/web@a@b'])
    expect(() => parsePlatform(source.replace('react/web', selection))).toThrow(/Invalid/)
})

it('limits source paths and supports reviewed root, adjacent and browser tests', () => {
  for (const path of [
    'src/__tests__/App.spec.ts',
    'src/App.test.ts',
    'src/components/__tests__/Item.test.tsx',
    'e2e/catalogue.spec.ts',
  ]) {
    const profile = { paths, tests: { [path]: pair } }
    expect(repositoryProfile(JSON.stringify(profile), paths)).toEqual(profile)
  }
  for (const profile of [
    { paths: ['src/other.ts'], tests: {} },
    { paths: ['src/**'], tests: {} },
    { paths, tests: { 'src/services/key.test.ts': pair } },
    { paths, tests: { 'e2e/../scripts/a.test.ts': pair } },
    { paths, tests: { 'playwright.config.ts': pair } },
    { paths, tests: { 'src/App.spec.ts': { before: 'bad', after: pair.after } } },
    { paths, tests: {}, commands: ['anything'] },
  ])
    expect(() => repositoryProfile(JSON.stringify(profile), paths)).toThrow(
      /Invalid repository profile/,
    )
})

it('rejects explicit restrictions without printing ticket text or blocking normal copy', () => {
  const ticket = {
    title: 'Search',
    description: 'No products found.',
    acceptanceCriteria: ['Clear the search'],
  }
  expect(ticketPreflight(ticket)).toBeNull()
  expect(ticketPreflight({ ...ticket, title: 'Validation only' })).toBe('ticket_validation_only')
  expect(ticketPreflight({ ...ticket, acceptanceCriteria: ['Não implementar.'] })).toBe(
    'ticket_delivery_prohibited',
  )
  expect(ticketPreflight({ ...ticket, description: 'No implementation or AI delivery.' })).toBe(
    'ticket_delivery_prohibited',
  )
})

it('checks real staged blobs twice, restores only reviewed E2E expectations and rejects drift', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reviewed-tests-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const controller = join(dir, 'controller')
  const cwd = join(dir, 'work')
  for (const folder of ['scripts', 'policy'])
    cpSync(folder, join(controller, folder), { recursive: true })
  mkdirSync(join(controller, 'policy/profiles'), { recursive: true })
  writeFileSync(join(controller, 'nau.platform.yml'), source.replace('react/web', 'vue/web@store'))
  const unit = 'src/__tests__/App.spec.ts'
  const browser = 'e2e/catalogue.spec.ts'
  for (const folder of ['src/__tests__', 'e2e']) mkdirSync(join(cwd, folder), { recursive: true })
  const run = (cmd: string, args: string[], env = {}) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, ...env },
    })
  const git = (...args: string[]) => run('git', args).trim()
  const write = (file: string, text: string) => writeFileSync(join(cwd, file), text)
  const before = "expect(status).toBe('Empty')\n"
  const after = "expect(status).toBe('Clear search')\n"
  git('init', '-q')
  for (const path of [unit, browser, 'e2e/fixed.spec.ts']) write(path, before)
  write('playwright.config.ts', 'export default {}')
  git('add', '.')
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Base')
  const old = git('hash-object', unit)
  for (const path of [unit, browser]) write(path, after)
  const approved = { before: old, after: git('hash-object', unit) }
  writeFileSync(
    join(controller, 'policy/profiles/store.json'),
    JSON.stringify({ paths, tests: { [unit]: approved, [browser]: approved } }),
  )
  writeFileSync(
    join(controller, 'policy/browser/checks.json'),
    JSON.stringify([
      { target: 'storefront', ticket: 'APP-15', spec: 'basket.spec.ts', coverage: 'Basket' },
    ]),
  )
  const gate = (mode = '', ticket = 'APP-12') => {
    run(
      process.execPath,
      [
        join(controller, 'scripts/gate-cli.ts'),
        join(controller, 'policy/policy.json'),
        join(dir, 'result.json'),
        'storefront',
        ...(mode ? [mode] : []),
      ],
      { JIRA_KEY: ticket },
    )
    return JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
  }
  expect(gate().level).toBe('R2')
  for (const mode of ['--staged', '']) {
    const restricted = gate(mode, 'APP-15')
    expect(restricted.level).toBe('R3')
    expect(restricted.blockedRules).toContain('unlisted_path')
  }
  const result = join(dir, 'agent-output')
  mkdirSync(result)
  writeFileSync(
    join(result, 'result.json'),
    JSON.stringify({
      decision: 'out_of_scope',
      scopeReason: 'policy_unlisted_test',
      summary: 'private',
    }),
  )
  writeFileSync(
    join(result, 'agent-run.json'),
    JSON.stringify({ is_error: false, subtype: 'success' }),
  )
  const output = join(dir, 'output')
  const summary = run(
    process.execPath,
    [join(controller, 'scripts/jira-delivery-cli.ts'), 'result'],
    {
      AGENT_TARGET: 'storefront',
      AGENT_PROFILE: 'claude-code',
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      GITHUB_REPOSITORY: 'example-team/delivery-engine',
      GITHUB_REF: 'refs/heads/trunk',
      GITHUB_ACTOR: 'example-maintainer',
      GITHUB_RUN_ATTEMPT: '1',
    },
  )
  expect(summary).toContain('analysis / policy_unlisted_test')
  expect(readFileSync(output, 'utf8')).not.toContain('private')
  expect(gate('--staged').level).toBe('R2')
  const tree = git('write-tree')
  const restore = (sha: string) =>
    run(process.execPath, [join(controller, 'scripts/reviewed-baseline.ts')], {
      AGENT_TARGET: 'storefront',
      CHECKED_TREE: sha,
    })
  git('restore', '--source=HEAD', '--staged', '--worktree', '--', 'e2e')
  restore(tree)
  expect(git('write-tree')).toBe(tree)
  expect(readFileSync(join(cwd, 'e2e/fixed.spec.ts'), 'utf8')).toBe(before)
  write(browser, after + '// changed\n')
  expect(gate().blockedRules).toContain('unreviewed_expectation')
  expect(() => restore(git('write-tree'))).toThrow(/Command failed/)
  write(browser, after)
  write(unit, 'it.skip("bypass")\n')
  expect(gate().blockedRules).toEqual(
    expect.arrayContaining(['unreviewed_expectation', 'weakened_check']),
  )
  write(unit, after)
  write('src/other.ts', 'const x = 1')
  expect(gate().blockedRules).toContain('unlisted_path')
})

it('keeps React catalogue edits confined to the application component', () => {
  const profile = readFileSync('policy/profiles/catalogue-react.json', 'utf8')
  expect(repositoryProfile(profile, ['src/App.tsx'])).toEqual({ paths: ['src/App.tsx'], tests: {} })
  expect(() => repositoryProfile(profile, ['src/App.vue'])).toThrow(/Invalid/)
})
it('allows inspection but blocks both edit tools outside the controller list', () => {
  const root = mkdtempSync(join(tmpdir(), 'restricted-tests-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const path of ['src/__tests__/App.spec.ts', 'e2e/catalogue.spec.ts']) {
    const args = { path, content: 'changed', before: 'original', after: 'changed' }
    runTool(root, [], 'write', { path, content: 'original' })
    for (const name of ['write', 'replace_text']) {
      expect(() => runTool(root, [], name, args, paths)).toThrow('Protected file')
    }
    expect(runTool(root, [], 'read', { path }, paths)).toBe('original')
  }
  expect(runTool(root, [], 'write', { path: 'src/App.vue', content: 'original' }, paths)).toBe(
    'Written',
  )
  expect(
    runTool(
      root,
      [],
      'replace_text',
      { path: 'src/App.vue', before: 'original', after: 'changed' },
      paths,
    ),
  ).toBe('Replaced')
})
