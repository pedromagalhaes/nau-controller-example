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
  if (records.has(line)) return true
  if (!line.startsWith('{"refused":"budget_reservation",') || line.length > 256) return false
  try {
    const { requestBytes, toolOutputBytes, inputReserveMicroUsd } = JSON.parse(line)
    return (
      [requestBytes, toolOutputBytes, inputReserveMicroUsd].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      ) &&
      toolOutputBytes <= requestBytes &&
      line ===
        JSON.stringify({
          refused: 'budget_reservation',
          httpStatus: 403,
          requestBytes,
          toolOutputBytes,
          inputReserveMicroUsd,
          outputTokenCap: 0,
        })
    )
  } catch {
    return false
  }
}
