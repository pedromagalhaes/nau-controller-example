import { readFileSync, writeFileSync } from 'node:fs'
import { AnalysisError, implementationPrompt, validateAnalysis } from './requirements.ts'

let stage = 'configuration'
try {
  const [dir, profile, prompt] = process.argv.slice(2)
  if (!dir || !prompt || (profile !== 'codex' && profile !== 'claude-code')) throw new Error()
  stage = 'read_analysis'
  const raw = readFileSync(dir + '/analysis-run.json', 'utf8')
  let result = raw
  if (profile === 'claude-code') {
    stage = 'provider_envelope'
    const cli = JSON.parse(raw)
    if (cli.is_error !== false || cli.subtype !== 'success' || typeof cli.result !== 'string')
      throw new Error()
    result = cli.result
  }
  stage = 'validation'
  const analysis = validateAnalysis(result)
  const save = (name: string, text: string) =>
    writeFileSync(dir + '/' + name, text, { mode: 0o600, flag: 'wx' })
  if (analysis.decision === 'ready') {
    stage = 'read_prompt'
    const original = readFileSync(prompt, 'utf8')
    stage = 'write_prompt'
    save('implementation.md', implementationPrompt(original, result))
  } else {
    stage = 'write_result'
    save('agent-run.json', raw)
    if (profile === 'claude-code') save('result.json', analysis.data)
  }
  console.log(analysis.decision)
} catch (error) {
  const category = error instanceof AnalysisError ? error.issue : stage
  console.error(JSON.stringify({ phase: 'analysis', category }))
  process.exitCode = 1
}
