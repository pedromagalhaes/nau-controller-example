import { createCodexProxy } from './codex-proxy.ts'
import { agentProfile } from './agent-profiles.ts'

if (process.env.ALLOWED_MODELS !== agentProfile('codex').model)
  throw new Error('Unexpected agent model')
createCodexProxy({
  apiKey: process.env.OPENAI_API_KEY ?? '',
  maxUsd: Number(process.env.MAX_USD),
  maxRequests: Number(process.env.MAX_REQUESTS),
}).listen(8080, '0.0.0.0', () => console.log(JSON.stringify({ listening: 8080 })))
