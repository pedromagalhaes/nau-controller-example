import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readConfig } from './stack-profiles.ts'

type Selection = { stack: string; profile: string; layout?: string }

export function checkProfile(root: string, approved: Selection) {
  function file(path: string) {
    const location = join(root, path)
    const stat = lstatSync(location)
    if (!stat.isFile() || !stat.size) throw new Error('Expected regular file: ' + path)
    return { location, size: stat.size }
  }
  function text(path: string, limit: number) {
    const { location, size } = file(path)
    if (size > limit) throw new Error('Oversized file: ' + path)
    return readFileSync(location, 'utf8')
  }
  const plan = readConfig(text('nau.config.yml', 1024))
  if (plan.stack !== approved.stack || plan.profile !== approved.profile)
    throw new Error('Profile does not match the approved target')
  const node = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim()
  const tools = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const pkg = JSON.parse(text('package.json', 262144))
  if (text('.nvmrc', 64).trim() !== node || pkg.packageManager !== tools.packageManager)
    throw new Error('Expected the pinned Node and pnpm versions')
  file('pnpm-lock.yaml')
  file('AGENTS.md')
  if (
    ![pkg.dependencies, pkg.peerDependencies].some((deps) => typeof deps?.[plan.stack] === 'string')
  )
    throw new Error('Framework dependency missing')
  if (
    approved.layout === 'catalogue-react' &&
    (plan.stack !== 'react' ||
      pkg.scripts?.build !== 'run-p type-check "build-only {@}" --' ||
      pkg.scripts?.['build-only'] !== 'vite build')
  )
    throw new Error('React catalogue build contract mismatch')
  for (const check of plan.checks) {
    const command = pkg.scripts?.[check]
    if (typeof command !== 'string' || !command.trim()) throw new Error('Missing script: ' + check)
  }
  for (const path of plan.baseOnlyPaths) {
    const stat = lstatSync(join(root, path))
    if (path === 'e2e' ? !stat.isDirectory() : !stat.isFile())
      throw new Error('Invalid baseline path: ' + path)
  }
  return plan
}
