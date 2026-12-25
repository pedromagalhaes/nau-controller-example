import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { Readable } from 'node:stream'

export interface ProxyOptions {
  apiKey: string
  upstream: string
  allowedModels: string[]
  maxRequests: number
  maxUsd: number
  prices: Record<string, Price>
  maxBodyBytes?: number
  log?: (entry: Record<string, unknown>) => void
}

const ALLOWED_PATHS = new Set(['/v1/messages', '/v1/messages/count_tokens'])
const FORWARDED_HEADERS = ['content-type', 'accept', 'anthropic-version', 'anthropic-beta']
const DROPPED_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
])

// USD per million tokens.
export interface Price {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  // Some models charge more for every token once a prompt passes a size.
  longPrompt?: { aboveTokens: number; price: Omit<Price, 'longPrompt'> }
}

export interface Usage {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number }
}

export const DEFAULT_PRICES: Record<string, Price> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
  // For dry runs of the pipeline only, not for judging the agent.
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cacheWrite5m: 0.125,
    cacheWrite1h: 0.2,
    cacheRead: 0.01,
    longPrompt: {
      aboveTokens: 100_000,
      price: { input: 0.5, output: 2.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05 },
    },
  },
}

export function costOf(usage: Usage, base: Price): number {
  const written = usage.cache_creation_input_tokens ?? 0
  const promptTokens = (usage.input_tokens ?? 0) + written + (usage.cache_read_input_tokens ?? 0)
  const price =
    base.longPrompt && promptTokens > base.longPrompt.aboveTokens ? base.longPrompt.price : base
  const written1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const written5m = usage.cache_creation?.ephemeral_5m_input_tokens ?? written - written1h
  return (
    ((usage.input_tokens ?? 0) * price.input +
      (usage.output_tokens ?? 0) * price.output +
      written5m * price.cacheWrite5m +
      written1h * price.cacheWrite1h +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead) /
    1_000_000
  )
}

// A stream reports usage in message_start and again, cumulatively, in message_delta.
export function usageFromResponse(text: string): Usage {
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{')) {
    try {
      return (JSON.parse(trimmed) as { usage?: Usage }).usage ?? {}
    } catch {
      return {}
    }
  }
  const usage: Record<string, unknown> = {}
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) continue
    let event: { type?: string; message?: { usage?: object }; usage?: object }
    try {
      event = JSON.parse(line.slice(5)) as typeof event
    } catch {
      continue
    }
    const found =
      event.type === 'message_start'
        ? event.message?.usage
        : event.type === 'message_delta'
          ? event.usage
          : undefined
    for (const [key, value] of Object.entries(found ?? {})) {
      if (value !== null && value !== undefined) usage[key] = value
    }
  }
  return usage as Usage
}

export type Verdict = { ok: true; model: string } | { ok: false; status: number; error: string }

export function checkRequest(
  method: string,
  url: string,
  body: string,
  options: Pick<ProxyOptions, 'allowedModels'>,
): Verdict {
  const path = new URL(url, 'http://proxy').pathname
  if (method !== 'POST' || !ALLOWED_PATHS.has(path)) {
    return { ok: false, status: 403, error: `not allowed: ${method} ${path}` }
  }
  let model = ''
  try {
    model = String((JSON.parse(body) as { model?: unknown }).model ?? '')
  } catch {
    return { ok: false, status: 400, error: 'body is not JSON' }
  }
  if (!options.allowedModels.includes(model)) {
    return { ok: false, status: 403, error: `model not allowed: ${model}` }
  }
  return { ok: true, model }
}

// Whatever credentials the client sends are dropped; only the proxy's key reaches the API.
export function upstreamHeaders(incoming: IncomingHttpHeaders, apiKey: string): Headers {
  const headers = new Headers()
  for (const name of FORWARDED_HEADERS) {
    const value = incoming[name]
    if (typeof value === 'string') headers.set(name, value)
  }
  headers.set('x-api-key', apiKey)
  return headers
}

const round = (usd: number) => Math.round(usd * 1e6) / 1e6

export function createProxy(options: ProxyOptions): Server {
  const maxBody = options.maxBodyBytes ?? 32 * 1024 * 1024
  const log = options.log ?? ((entry) => console.log(JSON.stringify(entry)))
  let served = 0
  let spent = 0

  return createServer((req, res) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBody) tooLarge = true
      else chunks.push(chunk)
    })
    req.on('end', async () => {
      const reply = (status: number, error: string) => {
        log({ at: new Date().toISOString(), path: req.url, status, error })
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ type: 'error', error: { type: 'proxy_error', message: error } }))
      }
      if (tooLarge) return reply(413, 'request too large')
      const body = Buffer.concat(chunks).toString('utf8')
      const verdict = checkRequest(req.method ?? '', req.url ?? '', body, options)
      if (!verdict.ok) return reply(verdict.status, verdict.error)
      const price = options.prices[verdict.model]
      if (!price) return reply(403, `no price for model: ${verdict.model}`)
      if (served >= options.maxRequests) return reply(429, 'request limit reached for this run')
      if (spent >= options.maxUsd) return reply(429, 'cost limit reached for this run')
      served++

      try {
        const path = new URL(req.url ?? '/', 'http://proxy')
        const upstream = await fetch(`${options.upstream}${path.pathname}${path.search}`, {
          method: 'POST',
          headers: upstreamHeaders(req.headers, options.apiKey),
          body,
        })
        const headers: Record<string, string> = {}
        upstream.headers.forEach((value, name) => {
          if (!DROPPED_RESPONSE_HEADERS.has(name)) headers[name] = value
        })
        res.writeHead(upstream.status, headers)
        log({
          at: new Date().toISOString(),
          path: path.pathname,
          model: verdict.model,
          status: upstream.status,
          request: served,
        })
        if (!upstream.body) return res.end()
        const stream = Readable.fromWeb(upstream.body as never)
        const parts: Buffer[] = []
        let counted = false
        const count = () => {
          if (counted) return
          counted = true
          const usd = costOf(usageFromResponse(Buffer.concat(parts).toString('utf8')), price)
          spent += usd
          log({ at: new Date().toISOString(), usd: round(usd), spentUsd: round(spent) })
        }
        stream.on('data', (chunk: Buffer) => parts.push(chunk))
        stream.on('end', count)
        // A client that hangs up mid-stream is still charged for what was generated so far.
        res.on('close', () => {
          if (!stream.readableEnded) {
            stream.destroy()
            count()
          }
        })
        stream.pipe(res)
      } catch (error) {
        reply(502, `upstream error: ${(error as Error).message}`)
      }
    })
  })
}
