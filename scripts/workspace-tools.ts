import { lstatSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const maxFileBytes = 262144

export const tools = [
  ['list', 'List a directory, or . for the project root', 'path'],
  ['read', 'Read a project text file', 'path'],
  ['replace_text', 'Replace one unique literal in an existing file', 'path', 'before', 'after'],
  ['write', 'Write a complete project text file', 'path', 'content'],
  ['check', 'Run one approved pnpm command exactly as provided', 'command'],
].map(([name, description, ...keys]) => ({
  name,
  description,
  inputSchema: {
    type: 'object',
    properties: Object.fromEntries(keys.map((key) => [key, { type: 'string' }])),
    required: keys,
    additionalProperties: false,
  },
}))

export function runTool(
  root: string,
  commands: string[],
  name: string,
  args: Record<string, string>,
) {
  if (name === 'check') {
    const command = args.command
    if (!command || !/^pnpm [a-z:-]+$/.test(command) || !commands.includes(command))
      throw new Error('Unapproved command')
    const result = spawnSync('/opt/pnpm/node_modules/.bin/pnpm', [command.slice(5)], {
      cwd: root,
      timeout: 120000,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    })
    if (result.error) throw result.error
    return JSON.stringify({
      status: result.status,
      output: (result.stdout + result.stderr).slice(-16000),
    })
  }
  const parts = name === 'list' && args.path === '.' ? [] : args.path?.split('/')
  if (
    !parts ||
    parts.some((p) => !p || p.startsWith('.') || p === 'node_modules' || p.includes('\\'))
  )
    throw new Error('Invalid project path')
  if (
    (name === 'write' || name === 'replace_text') &&
    (!['src', 'e2e'].includes(parts[0] ?? '') ||
      parts.length < 2 ||
      parts.includes('package.json') ||
      parts.includes('nau.config.yml'))
  )
    throw new Error('Protected file')
  let path = root
  for (const [index, part] of parts.entries()) {
    path = join(path, part)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) throw new Error('Invalid project path')
    if (name === 'write' && !stat && index < parts.length - 1) mkdirSync(path)
  }
  if (name === 'list')
    return readdirSync(path)
      .filter((p) => !p.startsWith('.') && p !== 'node_modules')
      .join('\n')
      .slice(0, 16000)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isFile()) throw new Error('Invalid file')
  if (name === 'replace_text') {
    const { before, after } = args
    if (
      !stat ||
      stat.nlink !== 1 ||
      stat.size > maxFileBytes ||
      typeof before !== 'string' ||
      typeof after !== 'string' ||
      !before.trim() ||
      before === after ||
      Buffer.byteLength(after) > maxFileBytes
    )
      throw new Error('Invalid replacement')
    const bytes = readFileSync(path)
    const source = bytes.toString('utf8')
    if (!bytes.equals(Buffer.from(source)) || source.includes('\0'))
      throw new Error('Invalid text file')
    const start = source.indexOf(before)
    if (start < 0 || start !== source.lastIndexOf(before)) throw new Error('Expected one match')
    const result = source.slice(0, start) + after + source.slice(start + before.length)
    if (Buffer.byteLength(result) > maxFileBytes || result.includes('\0') || !result.isWellFormed())
      throw new Error('Invalid replacement')
    if (path.endsWith('.json')) {
      try {
        JSON.parse(result)
      } catch {
        throw new Error('Invalid JSON replacement')
      }
    }
    writeFileSync(path, result)
    return 'Replaced'
  }
  if (name === 'read' && stat && stat.size <= maxFileBytes) return readFileSync(path, 'utf8')
  if (
    name === 'write' &&
    typeof args.content === 'string' &&
    Buffer.byteLength(args.content) <= maxFileBytes
  ) {
    writeFileSync(path, args.content)
    return 'Written'
  }
  throw new Error('Unsupported operation')
}
