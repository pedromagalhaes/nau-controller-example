import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readFileSync, mkdtempSync, rmSync, mkdirSync, cpSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parsePlatform, platform } from '../platform.ts'

const source = readFileSync('scripts/__tests__/fixtures/client.yml', 'utf8')
it('retains the NAU defaults and separates controller settings from target declarations', () => {
  expect(platform).toMatchObject({
    repository: 'pedromagalhaes/ai-delivery-sandbox',
    defaultBranch: 'main',
    operator: 'pedromagalhaes',
    defaultAgent: 'codex',
    perRunUsd: 1,
  })
  expect([...platform.repositories.keys()]).toEqual(['nau-web', 'nau-lib-ui', 'nau-lib-core'])
  expect(parsePlatform(source).repositories.has('nau-web')).toBe(false)
})

it.each([
  ['version: 1', 'version: 2'],
  ['github:', 'github:\ngithub:'],
  ['  operator: example-maintainer', ''],
  ['  project: APP', '  project: APP\n  project: OTHER'],
  ['APP', 'A.*'],
  ['trunk', '../main'],
  ['example-team', 'other/owner'],
  ['example-delivery', 'app\n  extra: command'],
  ['storefront', 'delivery-engine'],
  ['storefront', '../path'],
  ['elements', 'StoreFront'],
  ['react/ui', 'angular/ui'],
  ['react/web', 'react/unknown'],
  ['  storefront: react/web\n  elements: react/ui', ''],
  ['[claude-code]', '[codex]'],
  ['[claude-code]', '[claude-code, other]'],
  ['[claude-code]', '[claude-code, claude-code]'],
  ['0.25', '0'],
  ['0.25', '1.01'],
  ['0.25', 'NaN'],
  ['0.25', '0.25\n  monthlyUsd: 5'],
  ['humanReview: true', 'humanReview: false'],
  ['networkIsolation: true', 'networkIsolation: false'],
  ['automaticMerge: false', 'automaticMerge: true'],
  ['Approved', 'Backlog'],
  ['Application', 'Category'],
  ['  targetField: Application', '  targetField: &alias'],
])('rejects invalid overrides of %s with %s', (from, to) => {
  expect(() => parsePlatform(source.replace(from, to))).toThrow(/Invalid/)
})

it('validates platform identity before credentialed steps and passes only reviewed target metadata', () => {
  const workflow = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  expect(workflow).not.toMatch(
    /pedromagalhaes|nau-web|nau-lib-|ai-delivery-sandbox|nau-delivery-agent/,
  )
  expect(workflow).toContain('github.event.repository.default_branch')
  expect(workflow.indexOf('jira-delivery-cli.ts pin')).toBeGreaterThan(0)
  expect(workflow.indexOf('jira-delivery-cli.ts pin')).toBeLessThan(workflow.indexOf('secrets.'))
  expect(workflow).toContain('AGENT_MAX_BUDGET_USD: ${{ needs.access.outputs.budget }}')
  expect(workflow).toContain('AGENT_PROXY_MAX_USD: ${{ needs.access.outputs.budget }}')
  expect(workflow).toContain('repos/$REPO/branches/$BASE_BRANCH')
  for (const [name, mode] of [
    ['jira-intake', 'intake'],
    ['codex-compatibility', 'probe'],
  ]) {
    const file = readFileSync('.github/workflows/' + name + '.yml', 'utf8')
    const check = file.indexOf('platform-cli.ts ' + mode)
    expect(check).toBeGreaterThan(0)
    expect(check).toBeLessThan(file.indexOf('secrets.'))
  }
})

it('uses the controller file from its own checkout even when publishing in the target', ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'platform-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const controller = join(root, 'controller')
  mkdirSync(controller)
  for (const dir of ['scripts', 'policy']) cpSync(dir, join(controller, dir), { recursive: true })
  writeFileSync(join(controller, 'nau.platform.yml'), source)
  writeFileSync(join(root, 'nau.platform.yml'), 'version: 0')
  const env = {
    GITHUB_REPOSITORY: 'example-team/delivery-engine',
    GITHUB_ACTOR: 'example-maintainer',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF: 'refs/heads/trunk',
    AGENT_TARGET: 'storefront',
    JIRA_KEY: 'APP-1',
    CHANGE_ID: '77',
  }
  const run = (mode: string, overrides = {}) =>
    spawnSync(process.execPath, [join(controller, 'scripts/platform-cli.ts'), mode], {
      cwd: root,
      env: { ...env, ...overrides },
      encoding: 'utf8',
    })
  const output = join(root, 'outputs')
  const pin = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    process.argv[2] = 'pin'
    globalThis.fetch = async (url, options) => {
      if(options.headers.Authorization !== 'Bearer mock') throw new Error('Unexpected authorization')
      if(url !== 'https://api.github.com/repos/example-team/storefront/git/ref/heads/trunk') throw new Error('Unexpected request')
      return Response.json({ref:'refs/heads/trunk',object:{type:'commit',sha:'a'.repeat(40)}})
    }
    await import('./controller/scripts/jira-delivery-cli.ts')
  `,
    ],
    {
      cwd: root,
      env: {
        ...env,
        DELIVERY_MODE: 'access',
        GITHUB_TOKEN: 'mock',
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: root,
      },
      encoding: 'utf8',
    },
  )
  expect(pin.status).toBe(0)
  expect(readFileSync(output, 'utf8').trim().split('\n')).toEqual([
    'target=storefront',
    'branch=trunk',
    'app=example-delivery',
    'budget=0.25',
    'sha=' + 'a'.repeat(40),
    'repository=example-team/storefront',
  ])
  expect(run('publish').stdout).toBe('example-team/storefront\ntrunk\n')
  expect(run('intake').status).toBe(0)
  expect(run('probe').status).not.toBe(0)
  for (const overrides of [
    { GITHUB_ACTOR: 'outsider' },
    { GITHUB_REPOSITORY: 'other/delivery-engine' },
    { GITHUB_REF: 'refs/heads/main' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { AGENT_TARGET: 'unknown' },
    { JIRA_KEY: 'NAU-1' },
  ])
    expect(run('publish', overrides).status).toBe(1)
})
