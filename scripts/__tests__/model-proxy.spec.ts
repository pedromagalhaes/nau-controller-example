// @vitest-environment node
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  checkRequest,
  costOf,
  createProxy,
  DEFAULT_PRICES,
  upstreamHeaders,
  usageFromResponse,
} from '../model-proxy.ts'

const MODEL = 'claude-sonnet-5-5'
const body = (model = MODEL) => JSON.stringify({ model, max_tokens: 10, messages: [] })

describe('checkRequest', () => {
  const options = { allowedModels: [MODEL] }

  it('accepts a message request for an allowed model', () => {
    expect(checkRequest('POST', '/v1/messages?beta=true', body(), options)).toEqual({
      ok: true,
      model: MODEL,
    })
  })

  it.each([
    ['GET', '/v1/messages'],
    ['POST', '/v1/files'],
    ['POST', '/v1/messages/batches'],
    ['POST', '/v1/messages/../files'],
  ])('rejects %s %s', (method, url) => {
    expect(checkRequest(method, url, body(), options).ok).toBe(false)
  })

  it('rejects another model', () => {
    expect(checkRequest('POST', '/v1/messages', body('other-model'), options)).toMatchObject({
      ok: false,
      status: 403,
    })
  })
})

describe('upstreamHeaders', () => {
  it('replaces any client credentials with the proxy key', () => {
    const headers = upstreamHeaders(
      {
        'x-api-key': 'attacker-key',
        authorization: 'Bearer attacker',
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        cookie: 'a=b',
      },
      'real-key',
    )
    expect(headers.get('x-api-key')).toBe('real-key')
    expect(headers.get('authorization')).toBeNull()
    expect(headers.get('cookie')).toBeNull()
    expect(headers.get('anthropic-version')).toBe('2023-06-01')
  })
})

describe('createProxy', () => {
  let upstream: Server
  let proxy: Server
  let proxyUrl = ''
  const seen: IncomingHttpHeaders[] = []

  beforeAll(async () => {
    upstream = createServer((req, res) => {
      seen.push(req.headers)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    })
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamPort = (upstream.address() as AddressInfo).port

    proxy = createProxy({
      apiKey: 'real-key',
      upstream: `http://127.0.0.1:${upstreamPort}`,
      allowedModels: [MODEL],
      maxRequests: 2,
      maxUsd: 10,
      prices: DEFAULT_PRICES,
      log: () => {},
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  })

  afterAll(() => {
    proxy.close()
    upstream.close()
  })

  const post = (path: string, payload = body()) =>
    fetch(`${proxyUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'attacker-key' },
      body: payload,
    })

  it('forwards an allowed request with the real key', async () => {
    const res = await post('/v1/messages')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, path: '/v1/messages' })
    expect(seen.at(-1)?.['x-api-key']).toBe('real-key')
  })

  it('refuses a disallowed path without reaching the upstream', async () => {
    const before = seen.length
    const res = await post('/v1/files')
    expect(res.status).toBe(403)
    expect(seen.length).toBe(before)
  })

  it('stops after the request limit', async () => {
    expect((await post('/v1/messages')).status).toBe(200)
    expect((await post('/v1/messages')).status).toBe(429)
  })
})

const PRICE = DEFAULT_PRICES[MODEL]!

describe('costOf', () => {
  it('prices every kind of token', () => {
    const usd = costOf(
      {
        input_tokens: 1_000_000,
        output_tokens: 1_000_000,
        cache_read_input_tokens: 1_000_000,
        cache_creation_input_tokens: 2_000_000,
        cache_creation: {
          ephemeral_5m_input_tokens: 1_000_000,
          ephemeral_1h_input_tokens: 1_000_000,
        },
      },
      PRICE,
    )
    expect(usd).toBeCloseTo(2 + 10 + 0.1 + 2.5 + 4)
  })

  it('switches to the long-prompt price above the threshold', () => {
    const haiku = DEFAULT_PRICES['claude-haiku-5-5']!
    expect(costOf({ input_tokens: 50_000, output_tokens: 1_000_000 }, haiku)).toBeCloseTo(
      0.005 + 0.5,
    )
    expect(
      costOf(
        { input_tokens: 10_000, cache_read_input_tokens: 100_000, output_tokens: 1_000_000 },
        haiku,
      ),
    ).toBeCloseTo(0.005 + 0.005 + 2.5)
  })

  it('treats cache writes without a breakdown as 5-minute writes', () => {
    expect(costOf({ cache_creation_input_tokens: 1_000_000 }, PRICE)).toBeCloseTo(2.5)
  })
})

const sse = (input: number, output: number) =>
  [
    'event: message_start',
    `data: {"type":"message_start","message":{"usage":{"input_tokens":${input},"output_tokens":1}}}`,
    '',
    'event: message_delta',
    `data: {"type":"message_delta","usage":{"output_tokens":${output}}}`,
    '',
  ].join('\n')

describe('usageFromResponse', () => {
  it('reads a JSON response', () => {
    expect(usageFromResponse('{"usage":{"input_tokens":5,"output_tokens":7}}')).toEqual({
      input_tokens: 5,
      output_tokens: 7,
    })
  })

  it('takes the last cumulative output count from a stream', () => {
    expect(usageFromResponse(sse(100, 250))).toEqual({ input_tokens: 100, output_tokens: 250 })
  })

  it('returns nothing for a body without usage', () => {
    expect(usageFromResponse('not json')).toEqual({})
  })
})

describe('createProxy cost limit', () => {
  let upstream: Server
  let proxy: Server
  let proxyUrl = ''
  let calls = 0

  beforeAll(async () => {
    upstream = createServer((_req, res) => {
      calls++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      // 100k output tokens at USD 10 per million: USD 1 per request.
      res.end(sse(0, 100_000))
    })
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    proxy = createProxy({
      apiKey: 'real-key',
      upstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      allowedModels: [MODEL, 'unpriced-model'],
      maxRequests: 100,
      maxUsd: 1.5,
      prices: DEFAULT_PRICES,
      log: () => {},
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  })

  afterAll(() => {
    proxy.close()
    upstream.close()
  })

  const post = async (model = MODEL) => {
    const res = await fetch(`${proxyUrl}/v1/messages`, { method: 'POST', body: body(model) })
    await res.text()
    return res.status
  }

  it('refuses a model it has no price for, without reaching the upstream', async () => {
    expect(await post('unpriced-model')).toBe(403)
    expect(calls).toBe(0)
  })

  it('stops once the spend reaches the limit', async () => {
    expect(await post()).toBe(200)
    expect(await post()).toBe(200)
    expect(await post()).toBe(429)
    expect(calls).toBe(2)
  })
})
