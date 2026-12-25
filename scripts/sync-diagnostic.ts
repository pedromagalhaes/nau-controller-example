const stages = [
  'configuration',
  'trigger',
  'identity',
  'issue_read',
  'issue_recheck',
  'history',
  'approval',
  'evidence',
  'claim',
  'qa_plan',
  'comments_read',
  'comment_post',
  'comment_verify',
  'transitions_read',
  'transition_post',
] as const
export type SyncStage = (typeof stages)[number]
const categories = [
  'configuration',
  'not_authorised',
  'identity_mismatch',
  'issue_mismatch',
  'creator_mismatch',
  'status_mismatch',
  'revision_changed',
  'approval_mismatch',
  'evidence_mismatch',
  'invalid_response',
  'comment_mismatch',
  'unsafe_transition',
  'network',
  'timeout',
  'authentication',
  'permission',
  'not_found',
  'conflict',
  'rate_limit',
  'upstream',
  'unexpected_status',
  'invalid_request',
] as const
type Category = (typeof categories)[number]

export class SyncFailure extends Error {
  readonly stage: SyncStage
  readonly category: Category
  readonly httpStatus: number | null

  constructor(stage: SyncStage, category: Category, message: string, status?: number) {
    super(message)
    this.stage = stage
    this.category = category
    this.httpStatus =
      status && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null
  }
}

export function syncDiagnostic(error: unknown) {
  if (
    !(error instanceof SyncFailure) ||
    !stages.includes(error.stage) ||
    !categories.includes(error.category)
  )
    return { stage: 'sync', category: 'unexpected', httpStatus: null }
  const { stage, category, httpStatus } = error
  return { stage, category, httpStatus }
}

function httpCategory(status: number): Category {
  switch (status) {
    case 401:
      return 'authentication'
    case 403:
      return 'permission'
    case 404:
      return 'not_found'
    case 408:
    case 504:
      return 'timeout'
    case 409:
    case 412:
      return 'conflict'
    case 429:
      return 'rate_limit'
    default:
      if (status >= 500) return 'upstream'
      return status >= 400 ? 'invalid_request' : 'unexpected_status'
  }
}

export async function syncRequest(
  stage: SyncStage,
  send: () => Promise<Response>,
  expected: 200 | 201 | 204,
  label: 'Jira sync' | 'Delivery evidence',
) {
  let response: Response
  try {
    response = await send()
  } catch (error) {
    throw new SyncFailure(
      stage,
      error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network',
      'Request failed',
    )
  }
  const status = response.status
  if (status !== expected)
    throw new SyncFailure(stage, httpCategory(status), label + ' HTTP ' + status, status)
  if (expected !== 200) return
  try {
    const data = await response.json()
    if (!data || typeof data !== 'object' || (label === 'Jira sync' && Array.isArray(data)))
      throw new Error('Invalid object')
    return data
  } catch (error) {
    throw new SyncFailure(
      stage,
      error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'invalid_response',
      'Invalid response',
      status,
    )
  }
}
