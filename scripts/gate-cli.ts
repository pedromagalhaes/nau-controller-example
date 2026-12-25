import { targetPlan, targetPolicy } from './targets.ts'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import {
  evaluate,
  parseDiffLines,
  parseNameStatus,
  parseNumstat,
  parseRawModes,
  type FileChange,
  type Policy,
} from './gate.ts'

const [policyPath, outPath, target, mode] = process.argv.slice(2)
if (!policyPath || !outPath) {
  console.error('usage: node scripts/gate-cli.ts <policy.json> <out.json> [target]')
  process.exit(2)
}

const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 })

const shared = JSON.parse(readFileSync(policyPath, 'utf8')) as Policy
const policy = target === undefined ? shared : targetPolicy(target, shared, process.env.JIRA_KEY)
if (target !== undefined) {
  for (const path of targetPlan(target).baseOnlyPaths) {
    if (!git('ls-tree', '-r', '--name-only', 'HEAD', '--', path)) {
      throw new Error('Missing baseline files for ' + path)
    }
  }
}
if (mode !== '--staged') git('add', '-A')
const nameStatus = parseNameStatus(git('diff', '--cached', '--name-status', '--no-renames'))
const numstat = parseNumstat(git('diff', '--cached', '--numstat', '--no-renames'))
const raw = git('diff', '--cached', '--raw', '--no-abbrev', '--no-renames')
const modes = parseRawModes(raw)
const entries = new Map(
  raw.split('\n').map((line) => {
    const [meta, path] = line.split('\t')
    return [path, meta] as const
  }),
)
const diffLines = parseDiffLines(git('diff', '--cached', '-U0', '--no-renames'))

const changes: FileChange[] = nameStatus.map((entry) => ({
  ...entry,
  rawEntry: entries.get(entry.path) ?? '',
  added: numstat.get(entry.path)?.added ?? 0,
  deleted: numstat.get(entry.path)?.deleted ?? 0,
  addedLines: diffLines.added.get(entry.path) ?? [],
  deletedLines: diffLines.deleted.get(entry.path) ?? [],
  mode: modes.get(entry.path),
}))

const result = evaluate(policy, changes)

writeFileSync(outPath, JSON.stringify(result, null, 2))
console.log(`Gate: ${result.level ?? 'no changes'}`)
if (result.level === 'R3') console.log('Blocked rules:', JSON.stringify(result.blockedRules))
