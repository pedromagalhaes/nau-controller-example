import { parseJiraIssue } from '../jira.ts'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, afterEach } from 'vitest'
import { applyManualCopy, manualQA, requireManualTicket } from '../manual-qa.ts'
import { authorize } from '../jira-delivery.ts'
import { platform } from '../platform.ts'

const original = platform.workflow.profile
afterEach(() => {
  platform.workflow.profile = original
})
it('requires a separate approval, fresh human transition and exact manual scope', () => {
  platform.workflow.profile = 'assisted'
  const ticket = {
    source: 'jira' as const,
    key: 'NAU-11',
    status: 'Ready for AI',
    updated: '2026-12-24T11:00:00Z',
    requestedTarget: 'nau-web',
    targetRepository: 'nau-web',
    title: manualQA.title,
    description: manualQA.description,
    requestType: 'Content update',
    acceptanceCriteria: [...manualQA.criteria],
  }
  const approval = 'NAU-11:123:nau-web:manual-qa:runs-empty-v1'
  const check = (enabled = approval, actor = 'owner', manual = true, age = 0) =>
    authorize(
      ticket,
      { id: '123', created: ticket.updated, actor },
      'owner',
      'nau-web',
      '123',
      enabled,
      Date.parse(ticket.updated) + age,
      'codex',
      manual,
    )
  expect(check()).toMatchObject({ claim: 'approvals/NAU-11-123.json', analysis: '', prompt: '' })
  expect(() => check('NAU-11:123:nau-web:codex')).toThrow('approval mismatch')
  expect(() => check('NAU-11:123:nau-web:codex', 'owner', false)).toThrow('explicit mode')
  expect(() => check(approval, 'bot')).toThrow('Unapproved')
  expect(() => check(approval, 'owner', true, 900001)).toThrow('Stale')
  ticket.description += ' extra'
  expect(() => check()).toThrow('Unexpected manual')
})
it('updates only the two expected messages and refuses stale or linked files', () => {
  const root = mkdtempSync(join(tmpdir(), 'manual-qa-'))
  try {
    const dir = join(root, 'src/i18n')
    mkdirSync(dir, { recursive: true })
    const file = (locale: string) => join(dir, locale + '.json')
    const content = (empty: string) =>
      JSON.stringify({ runs: { empty, other: 'kept' } }, null, 2) + '\n'
    for (const edit of manualQA.edits) writeFileSync(file(edit.locale), content(edit.before))
    applyManualCopy(root)
    for (const edit of manualQA.edits)
      expect(readFileSync(file(edit.locale), 'utf8')).toBe(content(edit.after))
    writeFileSync(file('en'), content(manualQA.edits[0].before))
    expect(() => applyManualCopy(root)).toThrow('baseline')
    expect(readFileSync(file('en'), 'utf8')).toBe(content(manualQA.edits[0].before))
    rmSync(file('pt'))
    symlinkSync(file('en'), file('pt'))
    expect(() => applyManualCopy(root)).toThrow('Unsafe')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
it('skips model access and enforces R0 twice for the manual path', () => {
  const workflow = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  expect(workflow).toContain('manual_qa:')
  expect(workflow).toContain(
    'if: inputs.manual_qa\n        run: node pipeline/scripts/manual-qa-cli.ts',
  )
  expect(workflow).toContain('&& !inputs.manual_qa && steps.profile.outputs.agent')
  expect(workflow).toContain('Run the sealed agent\n        if: ${{ !inputs.manual_qa }}')
  expect(workflow.match(/if \[\[ "\$MANUAL_QA" == true \]\]; then test .* = R0; fi/g)).toHaveLength(
    2,
  )
})

it('accepts the documented Jira request with criteria in the description', () => {
  const doc = readFileSync('docs/jira-delivery.md', 'utf8')
  const section = doc.split('## Manual QA validation without a model')[1]!
  const description = section.split('```text')[1]!.split('```')[0]!.replace(/^   /gm, '').trim()
  const request = parseJiraIssue(
    {
      key: 'NAU-11',
      names: { customfield_1: 'Target repository', customfield_2: 'Request type' },
      fields: {
        summary: section.split('**')[1],
        description,
        project: { key: 'NAU' },
        status: { name: 'Ready for AI' },
        customfield_1: { value: 'nau-web' },
        customfield_2: { value: 'Content update' },
        updated: '2026-12-24T11:00:00Z',
      },
    },
    'NAU-11',
    true,
  )
  platform.workflow.profile = 'assisted'
  expect(() => requireManualTicket(request)).not.toThrow()
})
