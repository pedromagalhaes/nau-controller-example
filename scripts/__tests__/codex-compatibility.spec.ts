import { expect, it, vi } from 'vitest'
import { checkCompatibility, compatibilityCases } from '../codex-compatibility.ts'
import { codexReservation } from '../codex-proxy.ts'

function success(body: string, output = 50) {
  const response = { status: 'completed', usage: { input_tokens: 100, output_tokens: output } }
  return new Response(
    JSON.parse(body).stream
      ? 'data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n'
      : JSON.stringify(response),
  )
}

it('reserves less than ten cents across all six fixed requests', () => {
  const cases = compatibilityCases()
  expect(cases.map((c) => c.stage)).toEqual([
    'minimal',
    'streaming',
    'structured',
    'functions',
    'namespace',
    'proxy',
  ])
  const requests = cases.map((c) => JSON.parse(c.body))
  for (const [index, r] of requests.entries())
    expect(r).toMatchObject({
      model: 'gpt-5.4-mini',
      store: false,
      max_output_tokens: index === 0 ? 256 : 512,
    })
  expect(
    cases.reduce(
      (sum, c) => sum + codexReservation(c.body, JSON.parse(c.body).max_output_tokens),
      0,
    ),
  ).toBeLessThan(0.1)
  expect(requests[0].stream).toBeUndefined()
  expect(requests[0].input).toBe('Reply OK.')
  expect(requests[1].input).toBe(requests[0].input)
  expect(requests[2].input).toContain('No tools.')
  expect(requests[5].input[1].content[0].text).toBe(requests[2].input)
  expect(requests[1]).toMatchObject({ stream: true, reasoning: { effort: 'low' } })
  expect(requests[2].text.format).toMatchObject({ type: 'json_schema', strict: true })
  expect(requests[3].tools.map((t: { name: string }) => t.name)).toEqual([
    'list',
    'read',
    'replace_text',
    'write',
    'check',
  ])
  expect(requests[4].tools[0]).toMatchObject({
    type: 'namespace',
    name: 'mcp__nau',
    tools: requests[3].tools,
  })
  expect(requests[5].include).toEqual(['reasoning.encrypted_content'])
  expect(requests[5].tools[0].tools).toMatchObject(requests[3].tools)
  expect(requests[5].tools[0].tools[0].description).toBeTruthy()
  expect(requests[5].text.format.schema.properties.scopeReason.enum).toContain('type_contract')
  expect(requests[5].input.map((m: { role: string }) => m.role)).toEqual(['developer', 'user'])
})

it('accounts for all six requests without retrying', async () => {
  const log = vi.fn<(event: Record<string, unknown>) => void>()
  const request = vi.fn<(body: string) => Promise<Response>>(async (body: string) => success(body))
  expect(await checkCompatibility(request, log)).toBe(true)
  expect(request).toHaveBeenCalledTimes(6)
  expect(log.mock.calls[5]?.[0].spentUsd).toBeCloseTo(0.0018, 8)
})

it('refuses another request if its reserve exceeds the remaining budget', async () => {
  const log = vi.fn<(event: Record<string, unknown>) => void>()
  const request = vi.fn<(body: string) => Promise<Response>>(async (body: string) =>
    success(body, 4300),
  )
  expect(await checkCompatibility(request, log)).toBe(false)
  expect(request).toHaveBeenCalledTimes(5)
  expect(log).toHaveBeenLastCalledWith(
    expect.objectContaining({ stage: 'proxy', category: 'budget' }),
  )
})

it.each([
  [() => new Response('private', { status: 403 }), 'permission_denied'],
  [() => new Response('private'), 'invalid_usage'],
  [() => new Response('x'.repeat(1024 * 1024 + 1)), 'stream_error'],
  [
    () => {
      throw new Error('private')
    },
    'network',
  ],
  [
    () =>
      new Response('{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}'),
    'response_incomplete',
  ],
] as const)(
  'stops at the first failure without exposing provider details',
  async (make, category) => {
    const log = vi.fn<(event: Record<string, unknown>) => void>()
    const request = vi.fn<(body: string) => Promise<Response>>(async () => make())
    expect(await checkCompatibility(request, log)).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ stage: 'minimal', category }))
    expect(JSON.stringify(log.mock.calls)).not.toContain('private')
  },
)

it('stops at the namespace stage on an error inside a successful HTTP response', async () => {
  const log = vi.fn<(event: Record<string, unknown>) => void>()
  const request = vi.fn<(body: string) => Promise<Response>>(async (body: string) =>
    JSON.parse(body).tools?.[0]?.type === 'namespace'
      ? new Response('data: {"type":"error","code":"private","message":"private"}\n\n')
      : success(body),
  )
  expect(await checkCompatibility(request, log)).toBe(false)
  expect(request).toHaveBeenCalledTimes(5)
  expect(log).toHaveBeenLastCalledWith({
    stage: 'namespace',
    httpStatus: 200,
    category: 'response_error',
    reason: 'unknown',
    spentUsd: expect.any(Number),
  })
  expect(JSON.stringify(log.mock.calls)).not.toContain('private')
})
