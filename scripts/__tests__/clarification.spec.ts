// @vitest-environment node
import { referenceCli } from './reference-cli.ts'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { clarificationDiagnostic, clarificationGuide } from '../clarification.ts'
import { platform } from '../platform.ts'
import { analysisPrompt, analysisSchema } from '../requirements.ts'
import { buildPrompt } from '../prompt.ts'
import type { DeliveryTicket } from '../delivery-ticket.ts'

it('keeps both stages and both agents on the same closed vocabulary', () => {
  const ticket: DeliveryTicket = {
    source: 'jira',
    id: 'NAU-1',
    title: 'Filter',
    description: 'Filter the list',
    type: 'New feature',
    acceptanceCriteria: [],
    revision: '1',
    requestedTarget: 'nau-web',
    comments: [],
    images: [],
  }
  expect(analysisPrompt(ticket)).toContain(clarificationGuide)
  for (const agent of ['codex', 'claude-code'])
    expect(buildPrompt(ticket, agent)).toContain(clarificationGuide)
  for (const code of analysisSchema.properties.needsInfoReason.enum.filter(
    (value) => value !== 'none',
  )) {
    expect(clarificationDiagnostic(code, false).metadata.needsInfoReason).toBe(code)
    expect(clarificationGuide).toContain(code + ' | ')
  }
})

it('never interpolates unknown codes or agent text into a public question', () => {
  for (const code of [
    'none',
    'constructor',
    '__proto__',
    'filter_interaction\nprivate',
    null,
    ['data_source'],
    { question: 'private' },
  ]) {
    const result = clarificationDiagnostic(code, true)
    expect(result.metadata).toEqual({
      needsInfoPhase: 'implementation',
      needsInfoReason: 'unspecified',
    })
    expect(result.summary).not.toContain('private')
  }
})

it.each([
  ['codex', 'implementation', 'filter_interaction', 'reset'],
  ['codex', 'implementation', 'missing_attachment', 'unavailable attachment'],
  ['codex', 'analysis', 'missing_link_detail', 'linked page'],
  ['codex', 'implementation', 'missing_layout_detail', 'layout detail'],
  ['codex', 'implementation', 'missing_reference', 'unavailable reference'],
  ['claude-code', 'analysis', 'responsive_layout', 'narrow screen'],
])('records a safe %s diagnostic from the trusted runner', (agent, phase, reason, hint) => {
  const root = mkdtempSync(join(tmpdir(), 'nau-clarify-'))
  try {
    const dir = join(root, 'agent-output')
    mkdirSync(dir)
    const put = (name: string, text: string) => writeFileSync(join(dir, name), text)
    if (phase === 'implementation') put('implementation.md', 'private instructions')
    const raw = JSON.stringify(
      {
        decision: 'needs_info',
        scopeReason: 'none',
        needsInfoReason: reason,
        summary: 'private summary',
        questions: ['private question'],
        needsInfoPhase: 'spoof',
        changes: [],
        notes: [],
        not_verified: [],
        acceptance_criteria: [],
      },
      (key, value) => (key === 'needsInfoPhase' && agent === 'codex' ? undefined : value),
    )
    put(
      'agent-run.json',
      agent === 'codex'
        ? raw
        : JSON.stringify({ is_error: false, subtype: 'success', result: raw }),
    )
    put('result.json', raw)
    put('proxy-log.jsonl', JSON.stringify({ model: 'gpt-5.4-mini', request: 1, spentUsd: 0.03 }))
    put('duration-ms', '12')
    const output = join(root, 'outputs')
    const summary = join(root, 'summary')
    const log = execFileSync(process.execPath, [referenceCli('jira-delivery'), 'result'], {
      encoding: 'utf8',
      env: {
        AGENT_TARGET: 'nau-web',
        AGENT_PROFILE: agent,
        RUNNER_TEMP: root,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_REPOSITORY: platform.repository,
        GITHUB_REF: 'refs/heads/' + platform.defaultBranch,
        GITHUB_ACTOR: platform.operator,
        GITHUB_RUN_ATTEMPT: '1',
      },
    })
    const metadata = readFileSync(output, 'utf8')
    expect(metadata).toContain('decision=needs_info')
    expect(metadata).toContain('"needsInfoPhase":"' + phase + '"')
    expect(metadata).toContain('"needsInfoReason":"' + reason + '"')
    expect(readFileSync(summary, 'utf8')).toBe(log)
    expect(log).toContain(hint)
    expect(log + metadata).not.toMatch(/private|spoof/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
