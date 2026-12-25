import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

function classify(message: unknown) {
  if (typeof message !== 'string') return 'unknown'
  if (
    /context_length_exceeded|context window exceeded|exceeded.{0,80}context window/i.test(message)
  )
    return 'context_limit'
  if (/request refused by NAU/i.test(message)) return 'proxy_refusal'
  if (/timed out|timeout/i.test(message)) return 'timeout'
  if (/stream disconnected|stream closed/i.test(message)) return 'stream_interrupted'
  if (/MCP.{0,80}(failed to start|startup failed)/i.test(message)) return 'tool_startup'
  if (/invalid.{0,80}schema|schema validation/i.test(message)) return 'schema'
  return 'unknown'
}

function diagnose(path: string, code: number) {
  if (code === 124) return 'runtime_limit'
  if (code === 137) return 'killed'
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const tail = Buffer.alloc(Math.min(size, 65536))
    readSync(fd, tail, 0, tail.length, size - tail.length)
    const lines = tail.toString('utf8').split('\n')
    if (size > tail.length) lines.shift()
    for (const line of lines.reverse()) {
      try {
        const event = JSON.parse(line)
        if (event?.type !== 'turn.failed' && event?.type !== 'error') continue
        const reason = classify(event.type === 'error' ? event.message : event.error?.message)
        if (reason !== 'unknown') return reason
        return event.type === 'turn.failed' ? 'turn_failed' : 'cli_error'
      } catch {
        // Ignore non-JSON stderr and incomplete events.
      }
    }
    return 'unknown'
  } finally {
    closeSync(fd)
  }
}

const [phase, path, status] = process.argv.slice(2)
const exitCode = Number(status)
if (
  (phase === 'analysis' || phase === 'implementation') &&
  path &&
  Number.isInteger(exitCode) &&
  exitCode > 0 &&
  exitCode <= 255
) {
  let category = 'unavailable'
  try {
    category = diagnose(path, exitCode)
  } catch {
    // Diagnostic failures must preserve the original exit status.
  }
  console.log(JSON.stringify({ agent: 'codex', phase, exitCode, category }))
}
