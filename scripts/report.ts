import schema from './result-schema.json' with { type: 'json' }

// Earlier run records can still be read without offering these choices to the model.
export const readableScopeReasons = [
  ...schema.properties.scopeReason.enum,
  'policy_repository_rule',
  'policy_conflict',
  'policy_project_instruction',
]

export function publicReasons(decision: string, scopeReason: unknown, needsInfoReason: unknown) {
  if (decision !== 'out_of_scope' && scopeReason !== undefined && scopeReason !== 'none')
    throw new Error('Inconsistent scope reason')
  if (decision !== 'needs_info' && needsInfoReason !== undefined && needsInfoReason !== 'none')
    throw new Error('Inconsistent needs_info reason')
  const bounded = (value: unknown, allowed: string[]) =>
    typeof value === 'string' && value !== 'none' && allowed.includes(value) ? value : 'unspecified'
  if (decision === 'out_of_scope')
    return { scopeReason: bounded(scopeReason, readableScopeReasons) }
  if (decision === 'needs_info')
    return { needsInfoReason: bounded(needsInfoReason, schema.properties.needsInfoReason.enum) }
  return {}
}

export interface AgentResult {
  scopeReason?: string
  needsInfoReason?: string
  decision: 'implement' | 'needs_info' | 'out_of_scope'
  summary: string
  acceptance_criteria: string[]
  changes: string[]
  questions: string[]
  notes: string[]
  not_verified: string[]
}

export interface CliMetrics {
  turns: number | null
  costUsd: number | null
  durationMs: number | null
}

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

// Fields printed by the agent CLI with --output-format json; anything else is ignored.
export function parseCliOutput(raw: string | null): CliMetrics {
  if (!raw) return { turns: null, costUsd: null, durationMs: null }
  try {
    const data = JSON.parse(raw) as Record<string, unknown>
    return {
      turns: num(data.num_turns),
      costUsd: num(data.total_cost_usd),
      durationMs: num(data.duration_ms),
    }
  } catch {
    return { turns: null, costUsd: null, durationMs: null }
  }
}

export function parseAgentResult(raw: string | null): AgentResult | null {
  if (!raw) return null
  try {
    const data = JSON.parse(raw) as Record<string, unknown>
    if (
      typeof data.decision !== 'string' ||
      !schema.properties.decision.enum.includes(data.decision)
    )
      return null
    return {
      ...publicReasons(data.decision, data.scopeReason, data.needsInfoReason),
      decision: data.decision as AgentResult['decision'],
      summary: typeof data.summary === 'string' ? data.summary : '',
      acceptance_criteria: list(data.acceptance_criteria),
      changes: list(data.changes),
      questions: list(data.questions),
      notes: list(data.notes),
      not_verified: list(data.not_verified),
    }
  } catch {
    return null
  }
}
