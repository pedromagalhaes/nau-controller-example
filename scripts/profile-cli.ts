import { agentProfile } from './agent-profiles.ts'
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { checkProfile } from './profile-check.ts'
import { targetPlan } from './targets.ts'

const [target, root, sha] = process.argv.slice(2)
if (!target || !root) throw new Error('Expected target and checkout directory')
const approved = targetPlan(target)
if (sha !== undefined) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  if (!/^[a-f0-9]{40}$/.test(sha) || head !== sha) throw new Error('Target revision mismatch')
}
const plan = checkProfile(root, approved)
const requested = process.env.REQUESTED_AGENT ?? 'project'
const agent = requested === 'project' ? plan.agent : agentProfile(requested)
console.log(
  'Verified profile:',
  plan.stack,
  plan.profile,
  agent.name,
  agent.model,
  plan.checks.join(', '),
)
if (sha !== undefined && process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      'agent=' + agent.name,
      'model=' + agent.model,
      'cli=' + agent.package,
      'checks=' + JSON.stringify(plan.checks),
      'baseline=' + JSON.stringify(plan.baseOnlyPaths),
      '',
    ].join('\n'),
  )
}
