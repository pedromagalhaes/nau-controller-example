// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseAgentResult, parseCliOutput } from '../report.ts'

describe('parseAgentResult', () => {
  it('rejects missing, invalid or unknown decisions', () => {
    expect(parseAgentResult(null)).toBeNull()
    expect(parseAgentResult('not json')).toBeNull()
    expect(parseAgentResult('{"decision":"merge"}')).toBeNull()
  })

  it('fills missing lists', () => {
    expect(parseAgentResult('{"decision":"needs_info","questions":["Which form?"]}')).toMatchObject(
      {
        decision: 'needs_info',
        questions: ['Which form?'],
        notes: [],
      },
    )
  })
})

describe('parseCliOutput', () => {
  it('reads only known fields from the CLI output', () => {
    expect(
      parseCliOutput('{"num_turns":12,"total_cost_usd":0.42,"duration_ms":61000,"extra":"x"}'),
    ).toEqual({ turns: 12, costUsd: 0.42, durationMs: 61000 })
    expect(parseCliOutput('not json')).toEqual({ turns: null, costUsd: null, durationMs: null })
    expect(parseCliOutput('{"num_turns":"12"}').turns).toBeNull()
  })
})
