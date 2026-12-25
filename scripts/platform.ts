import { parseWorkflow } from './workflow-profiles.ts'
import { lstatSync, readFileSync } from 'node:fs'

const maxBytes = 16384
const filename = new URL('../nau.platform.yml', import.meta.url)
const sections = ['github', 'jira', 'agent', 'budget', 'security', 'repositories', 'workflow']

function invalid(): never {
  throw new Error('Invalid nau.platform.yml')
}

// Only the workflow section accepts named nested mappings.
export function parsePlatform(source: string) {
  if (Buffer.byteLength(source) > maxBytes) invalid()
  const entries = new Map<string, string>()
  const seen = new Set<string>()
  const groups = new Set<string>()
  let section = ''
  let group = ''
  for (const line of source.split(/\r?\n/)) {
    if (/^ *(#.*)?$/.test(line)) continue
    if (!entries.size) {
      if (line.trimEnd() !== 'version: 1') invalid()
      entries.set('version', '1')
      continue
    }
    const header = /^([a-z]+): *$/.exec(line)?.[1]
    if (header) {
      if (!sections.includes(header) || seen.has(header)) invalid()
      group = ''
      section = header
      seen.add(header)
      continue
    }
    if (section === 'workflow' && !line.startsWith('    ')) {
      group = ''
      const nested = /^  (approval|transitions|comments|deployments|qa): *$/.exec(line)?.[1]
      if (nested) {
        if (groups.has(nested)) invalid()
        groups.add(nested)
        group = nested + '.'
        continue
      }
    }
    const pair = /^  ([A-Za-z0-9._-]+): +([^\s#][^#]*?) *$/.exec(group ? line.slice(2) : line)
    if (section === 'workflow' && group !== 'deployments.' && pair?.[1]?.includes('.')) invalid()
    if (!section || !pair) invalid()
    const key = section + '.' + group + pair[1]
    if (entries.has(key)) invalid()
    entries.set(key, pair[2]!)
  }
  for (const name of groups) {
    if (![...entries.keys()].some((key) => key.startsWith('workflow.' + name + '.'))) invalid()
  }
  entries.delete('version')
  function take(key: string, pattern: RegExp) {
    const value = entries.get(key)
    if (!value || !pattern.test(value)) throw new Error('Invalid platform setting: ' + key)
    entries.delete(key)
    return value
  }
  const login = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/
  const repo = /^(?!.*\.\.)(?!.*\.git$)[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/i
  const organisation = take('github.organisation', login)
  const controller = take('github.controller', repo)
  const defaultBranch = take(
    'github.defaultBranch',
    /^(?!run-log$)(?!.*\.\.)(?!.*\.lock$)[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}(?<!\.)$/,
  )
  const operator = take('github.operator', login)
  const appSlug = take('github.appSlug', /^[a-z0-9][a-z0-9-]{0,99}$/)
  const label = /^[\p{L}\p{N}][\p{L}\p{N} ._()/-]{0,99}$/u
  const workflow = parseWorkflow(seen.has('workflow'), entries, take)
  const jira = {
    project: take('jira.project', /^[A-Z][A-Z0-9_]{1,39}$/),
    fromStatus: workflow.approval.from,
    triggerStatus: workflow.approval.to,
    targetField: take('jira.targetField', label),
    criteriaField: take('jira.criteriaField', label),
    typeField: take('jira.typeField', label),
    unknownTarget: take('jira.unknownTarget', label),
  }
  if (new Set([jira.targetField, jira.criteriaField, jira.typeField]).size !== 3) invalid()
  const defaultAgent = take('agent.default', /^(codex|claude-code)$/)
  const allowed = take('agent.allowed', /^\[(codex|claude-code)(, *(codex|claude-code))?\]$/)
    .slice(1, -1)
    .split(/, */)
  if (!allowed.includes(defaultAgent) || new Set(allowed).size !== allowed.length) invalid()
  const perRunUsd = Number(take('budget.perRunUsd', /^(?:1(?:\.00?)?|0\.\d{1,2})$/))
  if (perRunUsd <= 0) invalid()
  take('security.humanReview', /^true$/)
  take('security.automaticMerge', /^false$/)
  take('security.networkIsolation', /^true$/)
  const repositories = new Map<string, { stack: string; profile: string; layout?: string }>()
  for (const [name] of workflow.deployments) {
    if (!entries.has('repositories.' + name)) invalid()
  }
  const names = new Set([controller.toLowerCase(), jira.unknownTarget.toLowerCase()])
  for (const [key, value] of entries) {
    const name = key.slice('repositories.'.length)
    if (
      !key.startsWith('repositories.') ||
      !repo.test(name) ||
      names.has(name.toLowerCase()) ||
      !/^(vue|react)\/(web|ui|core)(?:@[a-z][a-z0-9-]{0,62})?$/.test(value)
    )
      invalid()
    names.add(name.toLowerCase())
    const [selection, layout] = value.split('@')
    const [stack, profile] = selection!.split('/')
    if (layout && profile !== 'web') invalid()
    repositories.set(name, { stack: stack!, profile: profile!, ...(layout ? { layout } : {}) })
  }
  if (!repositories.size) invalid()
  return {
    organisation,
    controller,
    repository: organisation + '/' + controller,
    defaultBranch,
    operator,
    appSlug,
    jira,
    workflow,
    defaultAgent,
    allowed,
    perRunUsd,
    repositories,
  }
}

const stat = lstatSync(filename)
if (!stat.isFile() || stat.size > maxBytes) invalid()
export const platform = parsePlatform(readFileSync(filename, 'utf8'))

export function verifyController(env: NodeJS.ProcessEnv, operation: 'intake' | 'delivery') {
  if (
    env.GITHUB_REPOSITORY !== platform.repository ||
    env.GITHUB_REF !== 'refs/heads/' + platform.defaultBranch
  )
    throw new Error('Unexpected controller or branch')
  if (
    operation === 'delivery' &&
    (env.GITHUB_ACTOR !== platform.operator || env.GITHUB_RUN_ATTEMPT !== '1')
  )
    throw new Error('Unexpected operator or attempt')
}
