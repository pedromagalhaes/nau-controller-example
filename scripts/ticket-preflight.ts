import type { JiraIssue } from './delivery-ticket.ts'

const validationOnly =
  /\b(?:validation only|validate (?:intake|the baseline|intake and the existing baseline) only|read[- ]only (?:pilot|rehearsal)|apenas validação|apenas validar|só validação)\b/u
const prohibited =
  /\b(?:no (?:ai delivery|implementation|code changes)|do not (?:implement|modify code|change code|use ai)|sem (?:implementação|entrega com ia|alterações (?:de|ao) código)|não (?:implementar|usar ia|alterar (?:o )?código))\b/u

export function ticketPreflight(
  ticket: Pick<JiraIssue, 'title' | 'description' | 'acceptanceCriteria'>,
) {
  for (const field of [ticket.title, ticket.description, ...ticket.acceptanceCriteria]) {
    const text = field.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ')
    if (prohibited.test(text)) return 'ticket_delivery_prohibited'
    if (validationOnly.test(text)) return 'ticket_validation_only'
  }
  return null
}
