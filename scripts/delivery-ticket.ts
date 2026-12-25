import type { parseJiraIssue } from './jira.ts'

export type JiraIssue = ReturnType<typeof parseJiraIssue>

export interface DeliveryTicket {
  source: 'jira'
  id: string
  title: string
  description: string
  type: string
  acceptanceCriteria: string[]
  revision: string
  requestedTarget: string | null
  comments: []
  images: []
}

export function deliveryTicket(ticket: JiraIssue): DeliveryTicket {
  return {
    source: 'jira',
    id: ticket.key,
    title: ticket.title,
    description: ticket.description,
    type: ticket.requestType,
    acceptanceCriteria: ticket.acceptanceCriteria,
    revision: ticket.updated,
    requestedTarget: ticket.requestedTarget,
    comments: [],
    images: [],
  }
}
