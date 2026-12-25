import { validKey } from './jira.ts'
import { platform } from './platform.ts'
import { targetPlan } from './targets.ts'
import { eventPlan, type DeliveryEvent } from './workflow-profiles.ts'

export function validateRun(run: string) {
  if (!/^[1-9]\d{0,19}$/.test(run)) throw new Error('Invalid delivery run')
}

export function deliveryEvent(run: string, event: DeliveryEvent) {
  validateRun(run)
  const plan = eventPlan(platform.workflow, event)
  return {
    id: run + '-1:' + event,
    event,
    profile: platform.workflow.profile,
    transitionPlanned: plan.transition !== null,
    commentPlanned: plan.comment,
    qaPlanned: plan.qa !== null,
  }
}

type RecordFields = {
  source: string
  runUrl: string
  targetRepo: string
  ticket: string
  outcome: string
  prNumber: number | null
  prUrl: string | null
}

export function deliveryEvents(run: string, record: RecordFields) {
  const started = deliveryEvent(run, 'started')
  const repo = targetPlan(record.targetRepo).repository
  if (
    record.source !== 'jira' ||
    typeof record.ticket !== 'string' ||
    !validKey(record.ticket) ||
    record.runUrl !== 'https://github.com/' + platform.repository + '/actions/runs/' + run
  )
    throw new Error('Invalid delivery identity')
  const number = record.prNumber
  if (record.outcome === 'pr' || record.outcome === 'pr_draft') {
    if (
      !number ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      record.prUrl !== 'https://github.com/' + repo + '/pull/' + number
    )
      throw new Error('Missing confirmed pull request')
    return [started, deliveryEvent(run, 'pr_created')]
  }
  if (
    !['blocked', 'failed', 'needs_info', 'out_of_scope'].includes(record.outcome) ||
    record.prUrl !== null ||
    number !== null
  )
    throw new Error('Invalid stopped delivery')
  return [started, deliveryEvent(run, 'blocked')]
}
