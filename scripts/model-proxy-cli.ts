import { createProxy, DEFAULT_PRICES, type Price } from './model-proxy.ts'

const apiKey = process.env.ANTHROPIC_API_KEY
if (!apiKey) {
  console.error('ANTHROPIC_API_KEY is not set')
  process.exit(2)
}

const allowedModels = (process.env.ALLOWED_MODELS ?? '')
  .split(',')
  .map((model) => model.trim())
  .filter(Boolean)
if (allowedModels.length === 0) {
  console.error('ALLOWED_MODELS is not set')
  process.exit(2)
}

const maxUsd = Number(process.env.MAX_USD)
if (!Number.isFinite(maxUsd) || maxUsd <= 0) {
  console.error('MAX_USD must be a positive number')
  process.exit(2)
}

const prices: Record<string, Price> = {
  ...DEFAULT_PRICES,
  ...(JSON.parse(process.env.MODEL_PRICES || '{}') as Record<string, Price>),
}

const port = Number(process.env.PROXY_PORT ?? 8080)
createProxy({
  apiKey,
  upstream: process.env.MODEL_UPSTREAM ?? 'https://api.anthropic.com',
  allowedModels,
  maxRequests: Number(process.env.MAX_REQUESTS ?? 400),
  maxUsd,
  prices,
}).listen(port, '0.0.0.0', () =>
  console.log(JSON.stringify({ listening: port, allowedModels, maxUsd })),
)
