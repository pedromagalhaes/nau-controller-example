// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { platform } from '../platform.ts'
import { referenceCli } from './reference-cli.ts'

it.each([
  ['edited', 'present', 'policy_repository_rule'],
  ['empty', 'empty', 'policy_local_execution'],
  ['missing', 'unknown', 'policy_test_authoring'],
  ['link', 'unknown', 'policy_repository_rule'],
])(
  'reports a bounded scope decision for a %s patch without publishing it',
  (kind, state, reason) => {
    const root = mkdtempSync(join(tmpdir(), 'nau-scope-'))
    try {
      const dir = join(root, 'agent-output')
      mkdirSync(dir)
      const put = (file: string, value: string) => writeFileSync(join(dir, file), value)
      put('implementation.md', 'private instructions')
      if (kind === 'edited') put('changes.patch', 'private diff')
      if (kind === 'empty') put('changes.patch', '')
      if (kind === 'link') symlinkSync('implementation.md', join(dir, 'changes.patch'))
      put(
        'agent-run.json',
        JSON.stringify({
          decision: 'out_of_scope',
          scopeReason: reason,
          needsInfoReason: 'none',
          summary: 'private summary',
          changes: ['private spoof'],
          notes: [],
          questions: [],
          not_verified: [],
          acceptance_criteria: [],
        }),
      )
      put('proxy-log.jsonl', JSON.stringify({ model: 'gpt-5.4-mini', request: 1, spentUsd: 0.03 }))
      put('duration-ms', '12')
      const output = join(root, 'output')
      const summary = join(root, 'summary')
      const log = execFileSync(process.execPath, [referenceCli('jira-delivery'), 'result'], {
        encoding: 'utf8',
        env: {
          AGENT_TARGET: 'nau-web',
          AGENT_PROFILE: 'codex',
          RUNNER_TEMP: root,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
          GITHUB_REPOSITORY: platform.repository,
          GITHUB_REF: 'refs/heads/' + platform.defaultBranch,
          GITHUB_ACTOR: platform.operator,
          GITHUB_RUN_ATTEMPT: '1',
        },
      })
      const metrics = readFileSync(output, 'utf8')
      expect(metrics).toContain('decision=out_of_scope')
      expect(metrics).toContain('"scopePatch":"' + state + '"')
      expect(log).toContain('implementation / ' + reason + '. Patch: ' + state + '. Gate skipped.')
      expect(readFileSync(summary, 'utf8')).toBe(log)
      expect(log + metrics).not.toContain('private')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
)

it('assigns a safe instruction to each current refusal without offering generic conflicts', async () => {
  const { scopeInstruction } = await import('../scope-guide.ts')
  const { analysisSchema } = await import('../requirements.ts')
  const reasons = analysisSchema.properties.scopeReason.enum
  for (const reason of reasons.filter((code) => code !== 'none'))
    expect(scopeInstruction(reason)).not.toBe('Unspecified')
  for (const legacy of [
    'policy_conflict',
    'policy_repository_rule',
    'policy_project_instruction',
    'private',
    '__proto__',
  ]) {
    expect(reasons).not.toContain(legacy)
    expect(scopeInstruction(legacy)).toBe('Unspecified')
  }
})
