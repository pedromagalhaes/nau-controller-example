import { deliveryTicket, type JiraIssue } from './delivery-ticket.ts'
import { platform } from './platform.ts'
import { matchesApprovalStatus, validKey, type latestJiraChange } from './jira.ts'
import { buildPrompt } from './prompt.ts'

type Change = Awaited<ReturnType<typeof latestJiraChange>>

export function approvalMarker(ticket: JiraIssue, change: Change, approver: string, now: number) {
  if (!approver.trim() || change.actor !== approver) throw new Error('Unapproved Jira actor')
  const created = Date.parse(change.created)
  if (
    !matchesApprovalStatus('to', ticket.statusId, ticket.status) ||
    created !== Date.parse(ticket.updated)
  ) {
    throw new Error('Jira approval does not match the current revision')
  }
  if (created > now || now - created > 15 * 60_000) throw new Error('Stale Jira transition')
  if (!validKey(ticket.key) || !/^\d+$/.test(change.id)) {
    throw new Error('Invalid Jira transition identity')
  }
  return 'jira-dry-run-' + ticket.key + '-' + change.id
}

export async function prepareTransition(
  ticket: JiraIssue,
  change: Change,
  approver: string,
  seen: (marker: string) => Promise<boolean>,
  now = Date.now(),
) {
  const marker = approvalMarker(ticket, change, approver, now)
  if (await seen(marker)) return { outcome: 'duplicate' } as const
  if (ticket.requestedTarget === null) return { outcome: 'missing target' } as const
  if (ticket.requestedTarget === platform.jira.unknownTarget)
    return { outcome: 'discovery pending' } as const
  return {
    outcome: 'prepared',
    marker,
    target: ticket.requestedTarget,
    prompt: buildPrompt(deliveryTicket(ticket)),
  } as const
}
