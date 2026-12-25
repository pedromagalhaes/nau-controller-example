import { agentProfile } from './agent-profiles.ts'
import {
  codexCost,
  codexRequest,
  codexReservation,
  httpCategory,
  StreamFailure,
} from './codex-proxy.ts'
import schema from './result-schema.json' with { type: 'json' }

const budget = 0.1
const maxOutput = 512
const model = agentProfile('codex').model
const prompt = 'No tools. Return needs_info, none, unspecified, OK, empty lists.'

export function compatibilityCases() {
  const input = [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] }]
  const text = {
    format: { type: 'json_schema', name: 'codex_output_schema', strict: true, schema },
  }
  const full = JSON.parse(
    codexRequest(
      JSON.stringify({
        model,
        stream: true,
        text,
        tools: [{ type: 'namespace', name: 'mcp__nau' }],
        input: [
          {
            type: 'message',
            role: 'developer',
            content: [{ type: 'input_text', text: 'Use only fictional data.' }],
          },
          ...input,
        ],
      }),
      budget,
    ),
  )
  const base = { model, store: false, input: 'Reply OK.' }
  const streaming = { ...base, stream: true, reasoning: full.reasoning }
  const structured = { ...streaming, input: prompt, text }
  // Only the final probe needs the full proxy descriptions.
  const tools = full.tools[0].tools.map(
    ({ type, name, parameters, strict }: Record<string, unknown>) => ({
      type,
      name,
      parameters,
      strict,
    }),
  )
  const functions = { ...structured, parallel_tool_calls: false, tools }
  return [
    ['minimal', base],
    ['streaming', streaming],
    ['structured', structured],
    ['functions', functions],
    ['namespace', { ...functions, tools: [{ ...full.tools[0], tools }] }],
    ['proxy', full],
  ].map(([stage, fields]) => ({
    stage,
    body: JSON.stringify({ ...fields, max_output_tokens: stage === 'minimal' ? 256 : maxOutput }),
  }))
}

async function readBounded(response: Response) {
  if (!response.body) throw new Error('Empty response')
  const parts: Buffer[] = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > 1024 * 1024) throw new Error('Response too large')
    parts.push(Buffer.from(chunk))
  }
  return Buffer.concat(parts).toString('utf8')
}

export async function checkCompatibility(
  request: (body: string) => Promise<Response>,
  log: (event: Record<string, unknown>) => void,
) {
  let spentUsd = 0
  for (const { stage, body } of compatibilityCases()) {
    if (spentUsd + codexReservation(body, JSON.parse(body).max_output_tokens) > budget) {
      log({ stage, category: 'budget', spentUsd })
      return false
    }
    let httpStatus: number | null = null
    let category = 'network'
    try {
      const response = await request(body)
      httpStatus = response.status
      if (!response.ok) {
        log({ stage, httpStatus, category: httpCategory(httpStatus), spentUsd })
        return false
      }
      category = 'stream_error'
      const raw = await readBounded(response)
      category = 'invalid_usage'
      let stream = raw
      if (stage === 'minimal') {
        const result = JSON.parse(raw)
        if (result.status !== 'completed') {
          const type = result.status === 'incomplete' ? 'response.incomplete' : 'response.failed'
          stream = 'data: ' + JSON.stringify({ type, response: result })
        } else {
          stream = 'data: ' + JSON.stringify({ type: 'response.completed', response: result })
        }
      }
      const usd = codexCost(stream)
      spentUsd += usd
      if (spentUsd > budget) {
        log({ stage, httpStatus, category: 'budget', spentUsd })
        return false
      }
      log({ stage, httpStatus, category: 'completed', usd, spentUsd })
    } catch (error) {
      const failure = error instanceof StreamFailure ? error : undefined
      log({
        stage,
        httpStatus,
        category: failure?.category ?? category,
        ...(failure && { reason: failure.reason }),
        spentUsd,
      })
      return false
    }
  }
  return true
}
