import { execFileSync } from 'node:child_process'
import { reviewedEntry } from './gate.ts'
import { installBrowserCheck } from './browser-check.ts'
import { targetPlan } from './targets.ts'

const target = targetPlan(process.env.AGENT_TARGET ?? '')
const tree = process.env.CHECKED_TREE ?? ''
if (!/^[a-f0-9]{40}$/.test(tree)) throw new Error('Invalid gated tree')
const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
for (const [path, pair] of Object.entries(target.reviewedTests ?? {})) {
  if (!path.startsWith('e2e/')) continue
  const diff = git('diff', '--raw', '--no-abbrev', '--no-renames', 'HEAD', tree, '--', path)
  if (!diff) continue
  if (diff !== reviewedEntry(pair) + '\t' + path + '\n') throw new Error('unreviewed_expectation')
  git('restore', '--source=' + tree, '--staged', '--worktree', '--', path)
}

installBrowserCheck(process.cwd(), target.name, process.env.JIRA_KEY ?? '')
