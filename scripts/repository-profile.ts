import { readFileSync } from 'node:fs'
import { matchesAny } from './gate.ts'

type Pair = { before: string; after: string }
export type ReviewedTests = Record<string, Pair>
type Profile = { paths: string[]; tests: ReviewedTests }

function invalid(): never {
  throw new Error('Invalid repository profile')
}

export function repositoryProfile(source: string, candidates: string[]): Profile {
  if (Buffer.byteLength(source) > 16384) invalid()
  const data = JSON.parse(source)
  if (!data || Object.keys(data).sort().join() !== 'paths,tests') invalid()
  const { paths, tests } = data as Profile
  if (!Array.isArray(paths) || !paths.length || new Set(paths).size !== paths.length) invalid()
  for (const path of paths) {
    if (
      typeof path !== 'string' ||
      !/^src\/(?:[\w-]+\/)*[\w-]+\.(vue|tsx?|jsx?)$/.test(path) ||
      path.includes('__tests__') ||
      !matchesAny(path, candidates)
    )
      invalid()
  }
  if (!tests || typeof tests !== 'object' || Array.isArray(tests)) invalid()
  for (const [path, pair] of Object.entries(tests)) {
    if (
      !/^(?:src\/(?:(?:components|pages|composables|hooks)\/(?:[\w-]+\/)*)?(?:__tests__\/)?|e2e\/(?:[\w-]+\/)*)[\w-]+\.(?:spec|test)\.[jt]sx?$/.test(
        path,
      ) ||
      !pair ||
      Object.keys(pair).sort().join() !== 'after,before' ||
      ![pair.before, pair.after].every(
        (id) => typeof id === 'string' && /^[a-f0-9]{40}$/.test(id),
      ) ||
      pair.before === pair.after
    )
      invalid()
  }
  return { paths, tests }
}

export function loadRepositoryProfile(name: string, candidates: string[]) {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(name)) invalid()
  return repositoryProfile(
    readFileSync(new URL('../policy/profiles/' + name + '.json', import.meta.url), 'utf8'),
    candidates,
  )
}
