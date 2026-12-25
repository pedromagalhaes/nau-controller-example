import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parsePlatform } from '../platform.ts'
import { previewWorkflow } from '../workflow-profiles.ts'

const source = readFileSync('scripts/__tests__/fixtures/nau.platform.yml', 'utf8')
const legacy = readFileSync('scripts/__tests__/fixtures/client.yml', 'utf8')
const custom = legacy.replace('  fromStatus: Backlog\n  triggerStatus: Approved\n', '').replace(
  '\nagent:',
  `
workflow:
  provider: jira
  profile: automated
  approval:
    from: Backlog
    to: Approved
    humanRequired: true
  transitions:
    started: Em curso
    pr_created: Em curso
    blocked: Backlog
  comments:
    pr_created: true
  qa:
    enabled: false
agent:`,
)

it('maps NAU without enabling any Jira writes or changing the delivery budget', () => {
  const config = parsePlatform(source)
  expect(config.jira).toMatchObject({ fromStatus: 'To Do', triggerStatus: 'Ready for AI' })
  expect(config.perRunUsd).toBe(1)
  expect(config.defaultAgent).toBe('codex')
  const plan = previewWorkflow(config.workflow)
  expect(plan.events.map((e) => e.mappedStatus)).toEqual([
    'In Progress',
    'In Review',
    null,
    'Ready for QA',
    null,
  ])
  expect(plan.events.every((e) => e.transition === null && !e.comment)).toBe(true)
  expect(plan.events.filter((e) => e.qa).map((e) => e.event)).toEqual(['deployed'])
  expect(plan.events.find((e) => e.event === 'deployed')?.qa).toEqual({
    enabled: true,
    language: 'en',
    generateTestPlan: true,
    includeEvidence: true,
  })
})

it('preserves the approval and defaults legacy clients to read-only plans', () => {
  const config = parsePlatform(legacy)
  expect(config.workflow.approval).toEqual({ from: 'Backlog', to: 'Approved', humanRequired: true })
  expect(
    previewWorkflow(config.workflow).events.every((e) => !e.transition && !e.comment && !e.qa),
  ).toBe(true)
})

it('supports shared and omitted states, independent budgets and optional QA', () => {
  const config = parsePlatform(custom)
  expect(config.perRunUsd).toBe(0.25)
  expect(config.defaultAgent).toBe('claude-code')
  expect(config.jira).toMatchObject({ fromStatus: 'Backlog', triggerStatus: 'Approved' })
  const { events } = previewWorkflow(config.workflow)
  expect(events.map((e) => e.transition)).toEqual(['Em curso', 'Em curso', null, null, 'Backlog'])
  expect(events.every((e) => !e.qa)).toBe(true)
  expect(events.filter((e) => e.comment).map((e) => e.event)).toEqual(['pr_created'])
})

it('limits assisted plans to opted-in comments and previews QA in the configured language', () => {
  const config = parsePlatform(
    source.replace('advisory', 'assisted').replace('language: en', 'language: pt-PT'),
  )
  const { events } = previewWorkflow(config.workflow)
  expect(events.every((e) => e.transition === null)).toBe(true)
  expect(events.filter((e) => e.comment).map((e) => e.event)).toEqual([
    'pr_created',
    'deployed',
    'blocked',
  ])
  expect(events.find((e) => e.event === 'deployed')?.qa?.language).toBe('pt-PT')
})

it.each([
  ['provider: jira', 'provider: github'],
  ['profile: advisory', 'profile: unknown'],
  ['humanRequired: true', 'humanRequired: false'],
  ['humanRequired: true', ''],
  ['to: Ready for AI', 'to: to do'],
  ['project: NAU', 'project: NAU\n  fromStatus: To Do'],
  ['started: In Progress', 'started: Ready  for ai'],
  ['started: In Progress', 'started: &alias'],
  ['started: In Progress', 'started: https://example.org'],
  ['started: In Progress', 'started: In Progress\n    started: Done'],
  ['started: In Progress', 'completed: Done'],
  ['transitions:', 'transitions:\n  transitions:'],
  ['  comments:', '  comments:\n    approved: true'],
  ['  qa:', '  qa:\n    perRunUsd: 2'],
  ['  qa:', '  qa:\n    automaticMerge: true'],
  ['enabled: true', 'enabled: false'],
  ['language: en', 'language: *ref'],
  ['pr_created: true', 'pr_created: yes'],
  ['  approval:', '  approval.from: To Do\n  approval:'],
  ['    merged: null', '  merged: null'],
  ['  qa:', '  qa:\nagent:'],
])('rejects invalid workflow setting %s -> %s', (from, to) => {
  expect(() => parsePlatform(source.replace(from, to))).toThrow(/Invalid/)
})

it('requires distinct canonical Jira status IDs as a pair when configured', () => {
  const ids = source.replace(
    '    from: To Do',
    '    from: To Do\n    fromId: 10003\n    toId: 10006',
  )
  expect(parsePlatform(ids).workflow.approval).toMatchObject({ fromId: '10003', toId: '10006' })
  for (const invalid of ['', '    toId: 10003', '    toId: 010006', '    toId: bad']) {
    expect(() => parsePlatform(ids.replace('    toId: 10006', invalid))).toThrow(
      /Invalid platform setting: workflow.approval.toId|Invalid approval status IDs/,
    )
  }
})
