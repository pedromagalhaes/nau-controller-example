const events = ['started', 'pr_created', 'merged', 'deployed', 'blocked'] as const
export type DeliveryEvent = (typeof events)[number]
type Mode = 'advisory' | 'assisted' | 'automated'

export interface WorkflowProfile {
  provider: 'jira'
  profile: Mode
  approval: { from: string; to: string; fromId?: string; toId?: string; humanRequired: true }
  transitions: Partial<Record<DeliveryEvent, string | null>>
  comments: Partial<Record<DeliveryEvent, boolean>>
  deployments: Map<string, string>
  qa: { enabled: boolean; generateTestPlan: boolean; includeEvidence: boolean; language: string }
}

const status = /^(?!null$|true$|false$)[\p{L}\p{N}][\p{L}\p{N} ._()/-]{0,99}$/iu
const normal = (value: string) => value.normalize('NFC').toLowerCase().replace(/ +/g, ' ')

export function parseWorkflow(
  configured: boolean,
  entries: Map<string, string>,
  take: (key: string, pattern: RegExp) => string,
): WorkflowProfile {
  const prefix = configured ? 'workflow.approval.' : 'jira.'
  const from = take(prefix + (configured ? 'from' : 'fromStatus'), status)
  const to = take(prefix + (configured ? 'to' : 'triggerStatus'), status)
  if (normal(from) === normal(to)) throw new Error('Invalid approval transition')
  const result: WorkflowProfile = {
    provider: 'jira',
    profile: 'advisory',
    approval: { from, to, humanRequired: true },
    transitions: {},
    comments: {},
    deployments: new Map(),
    qa: { enabled: false, generateTestPlan: false, includeEvidence: false, language: 'en' },
  }
  if (!configured) return result

  if (entries.has(prefix + 'fromId') || entries.has(prefix + 'toId')) {
    const id = /^[1-9]\d{0,19}$/
    result.approval.fromId = take(prefix + 'fromId', id)
    result.approval.toId = take(prefix + 'toId', id)
    if (result.approval.fromId === result.approval.toId)
      throw new Error('Invalid approval status IDs')
  }
  take('workflow.provider', /^jira$/)
  take('workflow.approval.humanRequired', /^true$/)
  result.profile = take('workflow.profile', /^(advisory|assisted|automated)$/) as Mode
  const flag = (key: string) => take(key, /^(true|false)$/) === 'true'
  for (const event of events) {
    const key = 'workflow.transitions.' + event
    if (entries.has(key)) {
      const destination = take(key, entries.get(key) === 'null' ? /^null$/ : status)
      if (normal(destination) === normal(to)) throw new Error('Invalid automatic approval')
      result.transitions[event] = destination === 'null' ? null : destination
    }
    const comment = 'workflow.comments.' + event
    if (entries.has(comment)) result.comments[event] = flag(comment)
  }
  const prefixDeployment = 'workflow.deployments.'
  for (const key of entries.keys()) {
    if (key.startsWith(prefixDeployment))
      result.deployments.set(key.slice(prefixDeployment.length), take(key, status))
  }
  if (entries.has('workflow.qa.enabled')) {
    result.qa.enabled = flag('workflow.qa.enabled')
    for (const option of ['generateTestPlan', 'includeEvidence'] as const) {
      const key = 'workflow.qa.' + option
      if (entries.has(key)) result.qa[option] = flag(key)
      if (result.qa[option] && !result.qa.enabled) throw new Error('Invalid disabled QA option')
    }
    if (entries.has('workflow.qa.language'))
      result.qa.language = take('workflow.qa.language', /^[a-z]{2,3}(-[A-Z]{2})?$/)
  }
  return result
}

export function eventPlan(workflow: WorkflowProfile, event: DeliveryEvent) {
  const mappedStatus = workflow.transitions[event] ?? null
  return {
    event,
    mappedStatus,
    transition: workflow.profile === 'automated' ? mappedStatus : null,
    comment: workflow.profile !== 'advisory' && workflow.comments[event] === true,
    qa: event === 'deployed' && workflow.qa.enabled ? workflow.qa : null,
  }
}

export function previewWorkflow(workflow: WorkflowProfile) {
  return {
    provider: workflow.provider,
    profile: workflow.profile,
    approval: workflow.approval,
    deployments: Object.fromEntries(workflow.deployments),
    events: events.map((event) => eventPlan(workflow, event)),
  }
}
