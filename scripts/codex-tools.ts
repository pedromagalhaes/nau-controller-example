import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { runTool, tools } from './workspace-tools.ts'

const { commands, writableFiles } = JSON.parse(readFileSync('/opt/agent-commands', 'utf8'))
if (!Array.isArray(commands) || (writableFiles !== null && !Array.isArray(writableFiles)))
  throw new Error('Invalid controller configuration')
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  const send = (payload: object) => console.log(JSON.stringify({ jsonrpc: '2.0', id, ...payload }))
  if (method === 'initialize')
    send({
      result: {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'nau', version: '1.0.0' },
      },
    })
  else if (method === 'tools/list') send({ result: { tools } })
  else if (method === 'tools/call') {
    try {
      if (process.env.NAU_PHASE === 'analysis') throw new Error('Analysis has no workspace')
      const text = runTool('/work', commands, params.name, params.arguments, writableFiles)
      send({ result: { content: [{ type: 'text', text }] } })
    } catch {
      send({
        result: { isError: true, content: [{ type: 'text', text: 'Operation refused or failed' }] },
      })
    }
  } else send({ error: { code: -32601, message: 'Method not found' } })
}
