import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { checkProfile } from '../profile-check.ts'
import { readConfig, stackProfile } from '../stack-profiles.ts'
import { targetPlan } from '../targets.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const config = 'version: 1\nstack: react\nprofile: web\n'
function project(stack: string, profile: string) {
  const root = mkdtempSync(join(tmpdir(), 'nau-profile-'))
  roots.push(root)
  const write = (name: string, data: string) => writeFileSync(join(root, name), data)
  const { packageManager } = JSON.parse(readFileSync('package.json', 'utf8'))
  const pkg = {
    packageManager,
    dependencies: { [stack]: '1' },
    scripts: Object.fromEntries(stackProfile(stack, profile).checks.map((key) => [key, 'example'])),
  }
  write('nau.config.yml', 'version: 1\nstack: ' + stack + '\nprofile: ' + profile + '\n')
  write('package.json', JSON.stringify(pkg))
  write('.nvmrc', readFileSync('.nvmrc', 'utf8'))
  write('AGENTS.md', 'Example')
  write('pnpm-lock.yaml', 'lockfileVersion: 9')
  if (profile === 'web') {
    mkdirSync(join(root, 'e2e'))
    write('playwright.config.ts', 'export default {}')
  }
  return { root, write, pkg }
}

it.each(['vue', 'react'])(
  'validates %s applications and libraries without running target scripts',
  (stack) => {
    for (const profile of ['web', 'ui', 'core']) {
      const { root } = project(stack, profile)
      const plan = checkProfile(root, { stack, profile })
      expect(plan.agent).toMatchObject({
        name: 'codex',
        provider: 'openai',
        model: 'gpt-5.4-mini',
      })
      const web = profile === 'web'
      const build = web && stack === 'vue' ? 'build-only' : 'build'
      expect(plan.checks).toEqual([
        'lint',
        'format:check',
        'type-check',
        'test',
        build,
        web ? 'test:e2e' : 'verify:dist',
      ])
      expect(plan.agentCommands).toContain('pnpm ' + build)
      expect(plan.agentCommands).not.toContain('pnpm test:e2e')
      expect(plan.baseOnlyPaths).toEqual(web ? ['e2e', 'playwright.config.ts'] : [])
    }
  },
)

it('isolates React paths and rejects unapproved profile changes', () => {
  const plan = readConfig('# Example\r\n' + config)
  expect(plan.R1).toContain('src/App.tsx')
  expect(plan.R1).not.toContain('src/App.vue')
  expect(stackProfile('react', 'core').R1).toContain('src/hooks/**')
  const { root } = project('react', 'web')
  expect(() => checkProfile(root, targetPlan('nau-web'))).toThrow('approved target')
  expect(() => checkProfile(root, { stack: 'react', profile: 'core' })).toThrow('approved target')
})

it.each([
  '',
  config.replace('1', '2'),
  config.replace('react', 'constructor'),
  config.replace('web', 'unknown'),
  config + 'stack: vue',
  config + 'checks: []',
  config + 'maxRisk: R3',
  config + 'run: arbitrary',
  config + '---',
  config + '  profile: core',
  config + '#'.repeat(1025),
])('rejects invalid declarations %#', (source) => {
  expect(() => readConfig(source)).toThrow(/Invalid|Unsupported|Oversized/)
})

it('blocks missing or indirect config, missing checks, drift and absent baselines', () => {
  const approved = { stack: 'react', profile: 'web' }
  const { root, write, pkg } = project('react', 'web')
  write('package.json', JSON.stringify({ ...pkg, scripts: {} }))
  expect(() => checkProfile(root, approved)).toThrow('Missing script')
  write('package.json', JSON.stringify({ ...pkg, dependencies: { vue: '3' } }))
  expect(() => checkProfile(root, approved)).toThrow('Framework')
  write('package.json', JSON.stringify({ ...pkg, packageManager: 'other' }))
  expect(() => checkProfile(root, approved)).toThrow('pinned')
  write('package.json', JSON.stringify(pkg))
  rmSync(join(root, 'playwright.config.ts'))
  expect(() => checkProfile(root, approved)).toThrow('playwright.config.ts')
  rmSync(join(root, 'nau.config.yml'))
  expect(() => checkProfile(root, approved)).toThrow('nau.config.yml')
  symlinkSync('AGENTS.md', join(root, 'nau.config.yml'))
  expect(() => checkProfile(root, approved)).toThrow('regular file')
})

it.each(['intake', 'delivery'])(
  'checks the pinned profile before side effects in Jira %s',
  (mode) => {
    const workflow = readFileSync('.github/workflows/jira-' + mode + '.yml', 'utf8')
    const step = mode === 'intake' ? 'intake' : 'pin'
    const validate = workflow.indexOf('scripts/profile-cli.ts')
    expect(validate).toBeGreaterThan(0)
    expect(workflow.slice(0, validate)).toContain('ref: ${{ steps.' + step + '.outputs.sha }}')
    expect(workflow).toContain('checks: ${{ steps.profile.outputs.checks }}')
    expect(validate).toBeLessThan(
      workflow.indexOf(mode === 'intake' ? 'Write a content-free receipt' : '- id: claim'),
    )
  },
)

it('restores the approved baseline without branching on the repository name', () => {
  const workflow = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  expect(workflow).not.toContain('== nau-web')
  expect(workflow).toContain('BASELINE: ${{ needs.access.outputs.baseline }}')
})

it('requires the reviewed React catalogue build to include build-only', () => {
  const { root, write, pkg } = project('react', 'web')
  const target = { stack: 'react', profile: 'web', layout: 'catalogue-react' }
  const build = 'run-p type-check "build-only {@}" --'
  const check = (command: string, inner: string) => {
    write(
      'package.json',
      JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, build: command, 'build-only': inner } }),
    )
    return checkProfile(root, target)
  }
  expect(check(build, 'vite build').agentCommands).toContain('pnpm build')
  expect(() => check('vite build', 'vite build')).toThrow('build contract')
  expect(() => check(build, 'true')).toThrow('build contract')
})
