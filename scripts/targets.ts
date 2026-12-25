import { browserCheck } from './browser-check.ts'
import { loadRepositoryProfile } from './repository-profile.ts'
import { stackProfile } from './stack-profiles.ts'
import { platform } from './platform.ts'
import type { Policy } from './gate.ts'

export function isTarget(value: unknown): value is string {
  return typeof value === 'string' && platform.repositories.has(value)
}

export function targetPlan(name: string, ticket = '') {
  const config = platform.repositories.get(name)
  if (!config) throw new Error('Unknown target repository')
  const base = stackProfile(config.stack, config.profile)
  const layout = config.layout ? loadRepositoryProfile(config.layout, base.R1) : null
  const browser = browserCheck(name, ticket)
  const writableFiles = layout && browser ? layout.paths : undefined
  return {
    browser,
    writableFiles,
    name,
    repository: platform.organisation + '/' + name,
    ...base,
    layout: config.layout,
    reviewedTests: layout?.tests,
    ...(layout
      ? { R0: [], R1: writableFiles ?? [...layout.paths, ...Object.keys(layout.tests)] }
      : {}),
  }
}

export function targetPolicy(name: string, shared: Policy, ticket = ''): Policy {
  const config = targetPlan(name, ticket)
  return {
    ...shared,
    contentLinks: undefined,
    forbidUnlisted: true,
    reviewedTests: config.reviewedTests,
    weakenedTests: config.reviewedTests
      ? { ...shared.weakenedTests, result: 'R3' }
      : shared.weakenedTests,
    forbidden: {
      result: 'R3',
      paths: [
        ...shared.forbidden.paths,
        'nau.platform.yml',
        '**/nau.platform.yml',
        'nau.config.yml',
        '**/nau.config.yml',
        'src/fixtures/index.ts',
        '**/package.json',
        '**/.npmrc',
        '**/.env*',
      ],
    },
    levels: { R0: { paths: config.R0 }, R1: { paths: config.R1 } },
  }
}

export async function resolveTarget(name: string, token: string | undefined) {
  const plan = targetPlan(name)
  if (!token?.trim()) throw new Error('Missing target read token')
  const response = await fetch(
    'https://api.github.com/repos/' + plan.repository + '/git/ref/heads/' + platform.defaultBranch,
    {
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    },
  )
  if (!response.ok) {
    const limited =
      response.status === 429 ||
      (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
    throw new Error('Target revision HTTP ' + response.status + (limited ? ' (rate limited)' : ''))
  }
  const ref = await response.json()
  const sha = ref?.object?.sha
  if (
    ref?.ref !== 'refs/heads/' + platform.defaultBranch ||
    ref.object?.type !== 'commit' ||
    typeof sha !== 'string' ||
    !/^[a-f0-9]{40}$/.test(sha)
  ) {
    throw new Error('Invalid target revision')
  }
  return { ...plan, sha }
}

export async function verifyTargetRevision(name: string, token: string, expectedSha: string) {
  const current = await resolveTarget(name, token)
  if (current.sha !== expectedSha) throw new Error('Target branch moved')
}
