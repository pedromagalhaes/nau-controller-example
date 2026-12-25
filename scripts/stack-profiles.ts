import { agentProfile } from './agent-profiles.ts'
import profiles from '../policy/stack-profiles.json' with { type: 'json' }

export function stackProfile(stack: string, profile: string) {
  if (!Object.hasOwn(profiles.stacks, stack) || !Object.hasOwn(profiles.profiles, profile))
    throw new Error('Unsupported stack or profile')
  const framework = profiles.stacks[stack as keyof typeof profiles.stacks]
  const role = profiles.profiles[profile as keyof typeof profiles.profiles]
  const paths =
    profile === 'web' ? framework.webPaths : profile === 'core' ? framework.corePaths : []
  const checks = [
    'lint',
    'format:check',
    'type-check',
    'test',
    ...(profile === 'web' ? [framework.webBuild, 'test:e2e'] : ['build', 'verify:dist']),
  ]
  return {
    stack,
    profile,
    checks,
    baseOnlyPaths: role.baseOnlyPaths,
    R0: role.R0,
    R1: [...role.R1, ...paths],
    agentCommands: checks.filter((check) => check !== 'test:e2e').map((check) => 'pnpm ' + check),
  }
}

export function readConfig(source: string) {
  const values = new Map<string, string>()
  if (source.length > 1024) throw new Error('Oversized nau.config.yml')
  for (const line of source.split(/\r?\n/)) {
    if (/^ *(#.*)?$/.test(line)) continue
    const entry = /^(version|stack|profile|agent): +([a-z0-9-]+) *(?: +#.*)?$/.exec(line)
    if (!entry || values.has(entry[1]!)) throw new Error('Invalid nau.config.yml')
    values.set(entry[1]!, entry[2]!)
  }
  if (values.get('version') !== '1') throw new Error('Unsupported nau.config.yml version')
  return {
    ...stackProfile(values.get('stack') ?? '', values.get('profile') ?? ''),
    agent: agentProfile(values.get('agent')),
  }
}
