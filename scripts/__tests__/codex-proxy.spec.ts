import { isRefusal } from '../codex-refusals.ts'
import { expect, it, vi } from 'vitest'
import type { AddressInfo } from 'node:net'
import { codexCost, codexRequest, codexReservation, createCodexProxy } from '../codex-proxy.ts'

const body = {
  model: 'gpt-5.4-mini',
  stream: true,
  store: true,
  input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'demo' }] }],
  tools: [{ type: 'namespace', name: 'mcp__nau' }, { type: 'web_search' }],
}
const event =
  'data: ' +
  JSON.stringify({
    type: 'response.completed',
    response: {
      usage: {
        input_tokens: 1000,
        output_tokens: 100,
        input_tokens_details: { cached_tokens: 100 },
      },
    },
  }) +
  '\n\n'

it('reconstructs the request with only approved local functions', () => {
  const data = JSON.parse(
    codexRequest(
      JSON.stringify({ ...body, service_tier: 'priority', max_output_tokens: 99999 }),
      1,
    ),
  )
  expect(data.store).toBe(false)
  expect(data.service_tier).toBeUndefined()
  expect(data.tools).toHaveLength(1)
  expect(data.tools[0].tools.map((tool: { name: string }) => tool.name)).toEqual([
    'list',
    'read',
    'replace_text',
    'write',
    'check',
  ])
  expect(data.max_output_tokens).toBe(8192)
  expect(() => codexRequest(JSON.stringify(body), 0.0001)).toThrow('Budget exhausted')
  for (const extra of [
    { model: 'other' },
    { model: 'gpt-5.3-codex' },
    { stream: false },
    { previous_response_id: 'ref' },
    { tools: [] },
    { input: [{ type: 'item_reference' }] },
    { input: [{ type: 'message', content: [{ type: 'input_image' }] }] },
  ]) {
    expect(() => codexRequest(JSON.stringify({ ...body, ...extra }), 1)).toThrow('Invalid Codex')
  }
})

function exchange(id: number, name = 'read', output = 'private'.repeat(100), args = '{}') {
  const call_id = String(id)
  return [
    { type: 'reasoning', encrypted_content: 'opaque'.repeat(800) + id },
    { type: 'function_call', namespace: 'mcp__nau', name, arguments: args, call_id },
    { type: 'function_call_output', call_id, output },
  ]
}

function history(...calls: ReturnType<typeof exchange>[]) {
  return JSON.stringify({ ...body, input: [...body.input, ...calls.flat()] })
}

it('retains the ticket, both recent reasoning items and the last exact read', () => {
  const raw = history(exchange(1), exchange(2), exchange(3, 'list'))
  const data = JSON.parse(codexRequest(raw, 0.25))
  expect(data.input[0]).toEqual(body.input[0])
  expect(data.input[1].call_id).toBe('1')
  expect(data.input[2].output).toContain('Identical result')
  expect(data.input.slice(3)).toEqual([...exchange(2), ...exchange(3, 'list')])
  expect(data.tool_choice).toBeUndefined()
  expect(() => codexRequest(history(exchange(1, 'shell'), exchange(2), exchange(3)), 1)).toThrow(
    'Invalid Codex',
  )
})

it('keeps different results and does not deduplicate across edits or checks', () => {
  for (const name of ['write', 'replace_text', 'check']) {
    const raw = history(exchange(1), exchange(2, name), exchange(3), exchange(4, 'read', 'changed'))
    const data = JSON.parse(codexRequest(raw, 1))
    expect(
      data.input.filter((item: { type: string }) => item.type === 'function_call_output'),
    ).toEqual(
      JSON.parse(raw).input.filter(
        (item: { type: string }) => item.type === 'function_call_output',
      ),
    )
    expect(data.tool_choice).toBeUndefined()
  }
})

it('reserves working headroom and uses a tool-free final turn only when needed', () => {
  const raw = history(exchange(1))
  const { max_output_tokens, ...request } = JSON.parse(codexRequest(raw, 1))
  expect(max_output_tokens).toBe(8192)
  const input = (Buffer.byteLength(JSON.stringify(request)) + 4096) * 0.75
  const budget = (input * 2 + 16384 * 0.75 + (2048 + 1500) * 4.5) / 1e6
  expect(JSON.parse(codexRequest(raw, budget)).max_output_tokens).toBe(1500)
  const remaining = (input + 10000) / 1e6
  const { max_output_tokens: cap, ...final } = JSON.parse(codexRequest(raw, remaining))
  expect(final.tool_choice).toBe('none')
  expect(codexReservation(JSON.stringify(final), cap)).toBeLessThanOrEqual(remaining)
  expect(() => codexRequest(raw, 0.001)).toThrow('Budget exhausted')
})

it('bounds repeated cycles and stops the proxy after the final response', async () => {
  const raw = history(...Array.from({ length: 6 }, (_, i) => exchange(i, i % 2 ? 'read' : 'list')))
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(event))
  const log = vi.fn<(event: Record<string, unknown>) => void>()
  const proxy = createCodexProxy({ apiKey: 'fixture', maxUsd: 0.25, maxRequests: 10, request, log })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  try {
    const post = () =>
      fetch('http://127.0.0.1:' + (proxy.address() as AddressInfo).port + '/v1/responses', {
        method: 'POST',
        body: raw,
      })
    expect((await post()).status).toBe(200)
    expect(JSON.parse(String(request.mock.calls[0]![1]!.body)).tool_choice).toBe('none')
    expect((await post()).status).toBe(429)
    expect(request).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ finalReason: 'no_progress', repeatedReads: 4 }),
    )
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|opaque|fixture/)
  } finally {
    proxy.close()
  }
})

it('reserves the next request even when previous charges are below the budget', () => {
  const remaining = 1 - 0.4481463
  expect(() => codexRequest(JSON.stringify(body), remaining)).not.toThrow()
  const large = JSON.stringify({ ...body, instructions: 'x'.repeat(320000) })
  expect(() => codexRequest(large, remaining)).not.toThrow()
  expect(() => codexRequest(large, 0.2)).toThrow('Budget exhausted')
})

it('reserves uncached mini input and caps output at the remaining budget', () => {
  const raw = JSON.stringify(body)
  const { max_output_tokens, ...request } = JSON.parse(codexRequest(raw, 1))
  expect(max_output_tokens).toBe(8192)
  const input = (Buffer.byteLength(JSON.stringify(request)) + 4096) * 0.75
  const budget = (tokens: number) => (input + tokens * 4.5) / 1e6
  expect(JSON.parse(codexRequest(raw, budget(256.5))).max_output_tokens).toBe(256)
  expect(() => codexRequest(raw, budget(255.5))).toThrow('Budget exhausted')
})

it('distinguishes local refusals without sending data or logging payloads', async () => {
  const output = 'private tool output €'
  const sample = JSON.stringify({
    ...body,
    input: [...body.input, { type: 'function_call_output', call_id: 'local', output }],
  })
  const request = vi.fn<typeof fetch>()
  const log = vi.fn<(event: Record<string, unknown>) => void>()
  const proxy = createCodexProxy({ apiKey: 'fixture', maxUsd: 0.001, maxRequests: 4, request, log })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  try {
    const url = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port + '/v1/responses'
    for (const payload of ['private', 'private', sample, 'x'.repeat(1048577)]) {
      const response = await fetch(url, { method: 'POST', body: payload })
      expect(response.status).toBe(payload.length > 1048576 ? 413 : 403)
      await response.text()
    }
    expect(request).not.toHaveBeenCalled()
    const { max_output_tokens: cap, ...payload } = JSON.parse(codexRequest(sample, 1))
    expect(cap).toBe(8192)
    const requestBytes = Buffer.byteLength(JSON.stringify(payload))
    const refusal = log.mock.calls[1]![0]
    expect(isRefusal(JSON.stringify(refusal))).toBe(true)
    for (const extra of [
      { spentUsd: 1 },
      { outputTokenCap: 256 },
      { requestBytes: -1 },
      { toolOutputBytes: 'private' },
    ])
      expect(isRefusal(JSON.stringify({ ...refusal, ...extra }))).toBe(false)
    expect(log.mock.calls).toEqual([
      [{ refused: 'invalid_request', httpStatus: 403 }],
      [
        {
          refused: 'budget_reservation',
          httpStatus: 403,
          requestBytes,
          toolOutputBytes: Buffer.byteLength(JSON.stringify(output)),
          inputReserveMicroUsd: Math.ceil((requestBytes + 4096) * 0.75),
          outputTokenCap: 0,
        },
      ],
      [{ refused: 'request_too_large', httpStatus: 413 }],
    ])
  } finally {
    proxy.close()
  }
})

it('accounts for cached input and refuses incomplete usage', () => {
  expect(codexCost(event)).toBeCloseTo((900 * 0.75 + 100 * 0.075 + 100 * 4.5) / 1e6, 9)
  expect(codexCost('event: response.completed\n' + event + 'data: [DONE]\n')).toBe(codexCost(event))
  expect(() => codexCost(event + event)).toThrow('Missing final usage')
  expect(() => codexCost('data: [DONE]')).toThrow('Missing final usage')
  expect(() => codexCost(event.replace('"cached_tokens":100', '"cached_tokens":1001'))).toThrow(
    'Missing final usage',
  )
})

it.each([true, false])(
  'enforces route, authentication and accounting, complete stream %s',
  async (complete) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(complete ? event : 'data: [DONE]'))
    const log = vi.fn<(event: Record<string, unknown>) => void>()
    const proxy = createCodexProxy({
      apiKey: 'fixture',
      maxUsd: 1,
      maxRequests: complete ? 1 : 4,
      request,
      log,
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    try {
      const url = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port
      const post = async (path: string) => {
        const response = await fetch(url + path, {
          method: 'POST',
          headers: { authorization: 'Bearer client', cookie: 'client' },
          body: JSON.stringify(body),
        })
        await response.text()
        return response.status
      }
      for (const path of ['/v1/messages', '/v1/responses?extra=1', '/v1/files'])
        expect(await post(path)).toBe(403)
      expect(request).not.toHaveBeenCalled()
      expect(await post('/v1/responses')).toBe(complete ? 200 : 502)
      expect(request).toHaveBeenCalledWith(
        'https://api.openai.com/v1/responses',
        expect.objectContaining({
          redirect: 'error',
          headers: {
            authorization: 'Bearer fixture',
            'content-type': 'application/json',
            accept: 'text/event-stream',
          },
        }),
      )
      expect(await post('/v1/responses')).toBe(429)
      expect(request).toHaveBeenCalledTimes(1)
      const byteCount = expect.any(Number)
      expect(log.mock.calls[1]![0]).toMatchObject(
        complete
          ? {
              request: 1,
              requestBytes: byteCount,
              toolOutputBytes: 0,
              outputTokenCap: 8192,
            }
          : { stopped: true },
      )
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/fixture|demo|client/)
    } finally {
      proxy.close()
    }
  },
)

it.each([
  [200, 'invalid_usage'],
  [400, 'invalid_request'],
  [401, 'authentication'],
  [403, 'permission_denied'],
  [404, 'not_found'],
  [408, 'timeout'],
  [429, 'rate_limit_or_quota'],
  [500, 'upstream_server'],
  [302, 'upstream_http'],
  [204, 'empty_response'],
  [null, 'network'],
] as const)('logs only safe diagnostics for upstream status %s', async (httpStatus, category) => {
  const calls = await checkFailure(httpStatus, 'private response')
  expect(calls).toEqual([[{ stopped: true, request: 1, httpStatus, category }]])
})

it.each([
  [
    'response.failed',
    { response: { error: { code: 'server_error', message: 'private' } } },
    'response_failed',
    'server_error',
  ],
  [
    'response.incomplete',
    {
      response: {
        incomplete_details: { reason: 'max_output_tokens' },
        usage: { input_tokens: 100, output_tokens: 10 },
      },
    },
    'response_incomplete',
    'max_output_tokens',
  ],
  [
    'error',
    { code: 'insufficient_quota', message: 'private' },
    'response_error',
    'insufficient_quota',
  ],
  ['error', { error: { code: 'private code', message: 'private' } }, 'response_error', 'unknown'],
  [
    'response.failed',
    { response: { error: { code: 'private code' } } },
    'response_failed',
    'unknown',
  ],
  [
    'response.incomplete',
    { response: { incomplete_details: { reason: 'private reason' } } },
    'response_incomplete',
    'unknown',
  ],
] as const)(
  'stops on %s and records only approved diagnostics',
  async (type, details, category, reason) => {
    const failure = 'data: ' + JSON.stringify({ type, ...details }) + '\r\n\r\n'
    const calls = await checkFailure(200, 'event: ' + type + '\r\n' + failure + event)
    expect(calls).toEqual([[{ stopped: true, request: 1, httpStatus: 200, category, reason }]])
    expect(() => codexCost(event + failure)).toThrow(category)
  },
)

it('recognizes an SSE error even without a JSON type', async () => {
  const calls = await checkFailure(200, 'event: error\ndata: {"message":"private"}\n\n')
  expect(calls).toEqual([
    [{ stopped: true, request: 1, httpStatus: 200, category: 'response_error', reason: 'unknown' }],
  ])
})

async function checkFailure(httpStatus: number | null, payload: string) {
  const request = vi.fn<typeof fetch>(async () => {
    if (httpStatus === null) throw new Error('private network details')
    return new Response(httpStatus === 204 ? null : payload, {
      status: httpStatus,
      statusText: 'private status',
      headers: { 'x-detail': 'private header' },
    })
  })
  const log = vi.fn<(event: Record<string, unknown>) => void>()
  const proxy = createCodexProxy({ apiKey: 'fixture', maxUsd: 1, maxRequests: 4, request, log })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  try {
    const url = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port + '/v1/responses'
    const post = () => fetch(url, { method: 'POST', body: JSON.stringify(body) })
    const response = await post()
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: { message: 'Request refused by NAU' } })
    expect((await post()).status).toBe(429)
    expect(request).toHaveBeenCalledTimes(1)
    return log.mock.calls
  } finally {
    proxy.close()
  }
}

it('keeps the minimum output reservation at the observed budget boundary', () => {
  const remaining = 0.25 - 0.1075896
  const raw = { ...body, instructions: '' }
  const { max_output_tokens, ...request } = JSON.parse(codexRequest(JSON.stringify(raw), 1))
  expect(max_output_tokens).toBe(8192)
  raw.instructions = 'x'.repeat(184248 - Buffer.byteLength(JSON.stringify(request)))
  expect(JSON.parse(codexRequest(JSON.stringify(raw), remaining)).max_output_tokens).toBe(256)
  raw.instructions += 'x'
  expect(() => codexRequest(JSON.stringify(raw), remaining)).toThrow('Budget exhausted')
})
