import { referenceCli } from './reference-cli.ts'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))
const workflow = readFileSync(join(root, '.github/workflows/jira-delivery.yml'), 'utf8')

it('keeps release creation separate from immutable tag protection', () => {
  const load = (name: string) => JSON.parse(readFileSync(join(root, 'policy', name), 'utf8'))
  const create = load('library-release-creators.json')
  const protect = load('library-release-tags.json')
  for (const rule of [create, protect]) {
    expect(rule.target).toBe('tag')
    expect(rule.enforcement).toBe('active')
    expect(rule.conditions.ref_name).toEqual({ include: ['refs/tags/v*'], exclude: [] })
  }
  expect(create.rules).toEqual([{ type: 'creation' }])
  expect(create.bypass_actors).toEqual([
    { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' },
  ])
  expect(protect.rules).toEqual([{ type: 'update' }, { type: 'deletion' }])
  expect(protect.bypass_actors).toEqual([])
})

it('requires confirmation before a paid claim and a safe verdict before upload', () => {
  const confirm = workflow.indexOf("inputs.mode == 'deliver' && !inputs.public_demo")
  expect(confirm).toBeGreaterThan(0)
  expect(confirm).toBeLessThan(workflow.indexOf('jira-delivery-cli.ts claim'))
  const upload = workflow.slice(
    workflow.indexOf('      - id: patch'),
    workflow.indexOf('\n  gate:'),
  )
  expect(upload).toContain(
    `if: contains(fromJSON('["R0","R1","R2"]'), steps.preflight.outputs.level)`,
  )
  expect(upload).toContain('retention-days: 1')
  expect(workflow).toContain("needs.agent.outputs.preflight == 'R3' && 'R3'")
  expect(workflow).toContain('agent-output/changes.patch')
})

it('classifies the collected index without printing generated text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'patch-privacy-'))
  const work = join(dir, 'work')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: work, stdio: 'pipe' })
  try {
    mkdirSync(work)
    git('init', '-q')
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--allow-empty',
      '-qm',
      'Base',
    )
    const file = join(work, 'src/utils/example.ts')
    mkdirSync(join(work, 'src/utils'), { recursive: true })
    const marker = 'SYNTHETIC_PRIVATE_TEXT'
    const verdict = join(dir, 'verdict.json')
    for (const [content, level] of [
      ['export const example = 1', 'R1'],
      ['// Content-Security-Policy ' + marker, 'R3'],
    ] as const) {
      writeFileSync(file, content)
      git('add', 'src/utils/example.ts')
      writeFileSync(file, 'unstaged')
      const log = execFileSync(
        process.execPath,
        [
          referenceCli('gate'),
          join(root, 'policy/policy.json'),
          verdict,
          'nau-lib-core',
          '--staged',
        ],
        {
          cwd: dir,
          encoding: 'utf8',
          env: { PATH: process.env.PATH, GIT_DIR: join(work, '.git'), GIT_WORK_TREE: work },
        },
      )
      expect(JSON.parse(readFileSync(verdict, 'utf8')).level).toBe(level)
      expect(log.trim()).toBe(
        level === 'R3' ? 'Gate: R3\nBlocked rules: ["protected_line"]' : 'Gate: R1',
      )
      expect(log).not.toContain('example.ts')
      expect(log).not.toContain(marker)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
