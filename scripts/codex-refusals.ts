export const refusals = {
  route_or_encoding: 403,
  budget_reservation: 403,
  invalid_request: 403,
  request_too_large: 413,
  busy: 429,
  request_limit: 429,
  budget_limit: 429,
} as const

const records = new Set(
  Object.entries(refusals).map(([refused, httpStatus]) => JSON.stringify({ refused, httpStatus })),
)

export function isRefusal(line: string) {
  return records.has(line)
}
