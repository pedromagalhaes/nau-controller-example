import { isTarget } from './targets.ts'
import { platform } from './platform.ts'

export function matchesApprovalStatus(side: 'from' | 'to', id: unknown, name: unknown) {
  const approval = platform.workflow.approval
  const expected = side === 'from' ? approval.fromId : approval.toId
  return expected === undefined ? name === approval[side] : id === expected
}

export function validKey(key: string) {
  return (
    key.startsWith(platform.jira.project + '-') &&
    /^[1-9]\d{0,9}$/.test(key.slice(platform.jira.project.length + 1))
  )
}

type ObjectValue = Record<string, unknown>

function object(value: unknown): ObjectValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Unexpected Jira response shape')
  }
  return value as ObjectValue
}

function required(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing Jira field: ' + field)
  return value.trim()
}

// Jira v3 uses Atlassian Document Format for multiline fields.
function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  const node = object(value)
  if (node.type === 'text' && typeof node.text === 'string') return node.text
  if (node.type === 'hardBreak') return '\n'
  if (['media', 'mediaSingle', 'mediaGroup', 'inlineCard', 'blockCard'].includes(String(node.type)))
    return ''
  if (!Array.isArray(node.content)) throw new Error('Unsupported Jira rich text')
  return node.content
    .map(plainText)
    .join(['paragraph', 'heading', 'codeBlock'].includes(String(node.type)) ? '' : '\n')
}

function lines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function isBoldTitle(block: ObjectValue) {
  return (
    block.type === 'paragraph' &&
    Array.isArray(block.content) &&
    block.content.length > 0 &&
    block.content.every((item) => {
      const node = object(item)
      return (
        node.type === 'text' &&
        Array.isArray(node.marks) &&
        node.marks.some((mark) => object(mark).type === 'strong')
      )
    })
  )
}

function readDescription(value: unknown, legacy: unknown) {
  const doc = typeof value === 'string' ? null : object(value)
  const blocks = doc?.type === 'doc' && Array.isArray(doc.content) ? doc.content : [value]
  const context: string[] = []
  const criteria: string[] = []
  let found = false
  let active = false
  for (const raw of blocks) {
    const block = typeof raw === 'string' ? { type: 'paragraph' } : object(raw)
    const label = block.type === 'paragraph' || block.type === 'heading'
    const list = block.type === 'bulletList' || block.type === 'orderedList'
    const body = plainText(raw)
    if (block.type === 'codeBlock') {
      active = false
      if (body.trim()) context.push(body)
      continue
    }
    const text = lines(body)
    if (!label && !list) active = false
    for (const line of text) {
      if (
        label &&
        /^(?:#{1,6}\s+)?(?:\*\*)?(?:acceptance criteria|critérios de aceitação)\s*:?(?:\*\*)?:?$/iu.test(
          line,
        )
      ) {
        if (found) throw new Error('Duplicate Jira acceptance criteria section')
        found = active = true
        continue
      }
      if (
        label &&
        (block.type === 'heading' ||
          (text.length === 1 && isBoldTitle(block)) ||
          /^(?:#{1,6}\s+|\*\*.+\*\*:?$|[^-*\d].+:$)/u.test(line))
      )
        active = false
      if (active) criteria.push(list ? line : line.replace(/^(?:[-*•]|\d+[.)])\s+/u, ''))
      else context.push(line)
    }
  }
  const fallback = legacy == null ? [] : lines(plainText(legacy))
  if (found && fallback.length && JSON.stringify(criteria) !== JSON.stringify(fallback))
    throw new Error('Conflicting Jira acceptance criteria')
  const acceptanceCriteria = found ? criteria : fallback
  if (found && !acceptanceCriteria.length)
    throw new Error('Missing Jira field: ' + platform.jira.criteriaField)
  return {
    description: required((found && context.join('\n')) || plainText(value), 'description'),
    acceptanceCriteria,
  }
}

export function parseJiraIssue(data: unknown, key: string, fromTransition: boolean) {
  const issue = object(data)
  const fields = object(issue.fields)
  const names = object(issue.names)
  if (!validKey(key) || issue.key !== key || object(fields.project).key !== platform.jira.project) {
    throw new Error('Jira issue or project mismatch')
  }
  const current = object(fields.status)
  const status = required(current.name, 'status')
  const statusId = typeof current.id === 'string' ? current.id : undefined
  if (fromTransition && !matchesApprovalStatus('to', statusId, status))
    throw new Error('Unexpected Jira status')

  function custom(name: string, optional = false) {
    const ids = Object.keys(fields).filter(
      (id) => /^customfield_\d+$/.test(id) && names[id] === name,
    )
    if (optional && ids.length === 0) return null
    if (ids.length !== 1) throw new Error('Missing or ambiguous Jira field: ' + name)
    return fields[ids[0]!]
  }

  const target = custom(platform.jira.targetField)
  const type = custom(platform.jira.typeField, true)
  const repo = target == null ? null : required(object(target).value, platform.jira.targetField)
  if (repo && repo !== platform.jira.unknownTarget && !isTarget(repo)) {
    throw new Error('Unknown target repository')
  }
  return {
    source: 'jira' as const,
    key,
    status,
    ...(statusId ? { statusId } : {}),
    title: required(fields.summary, 'summary'),
    ...readDescription(fields.description, custom(platform.jira.criteriaField, true)),
    requestType:
      type == null ? 'Unspecified' : required(object(type).value, platform.jira.typeField),
    requestedTarget: repo,
    targetRepository: repo === platform.jira.unknownTarget ? null : repo,
    updated: required(fields.updated, 'updated'),
  }
}

export function issueUrl(key: string, cloudId: string) {
  if (!validKey(key)) throw new Error('Invalid Jira key')
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(cloudId))
    throw new Error('Invalid Jira cloud ID')
  return new URL(`https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/issue/${key}`)
}

async function jiraGet(
  key: string,
  query: URLSearchParams,
  path: string,
  cloudId: string,
  authorization: string,
) {
  const url = issueUrl(key, cloudId)
  url.pathname += path
  url.search = query.toString()
  const response = await fetch(url, {
    headers: { Authorization: authorization, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('Jira HTTP ' + response.status)
  return object(await response.json())
}

export function issueQuery() {
  return new URLSearchParams({
    expand: 'names',
    fields: '*all,-comment,-attachment,-worklog',
  })
}

export async function readJiraIssue(
  key: string,
  fromTransition: boolean,
  cloudId: string,
  authorization: string,
) {
  const query = issueQuery()
  return parseJiraIssue(await jiraGet(key, query, '', cloudId, authorization), key, fromTransition)
}

export async function latestJiraChange(key: string, cloudId: string, authorization: string) {
  const page = (startAt: number) =>
    jiraGet(
      key,
      new URLSearchParams({ startAt: String(startAt), maxResults: '1' }),
      '/changelog',
      cloudId,
      authorization,
    )
  const first = await page(0)
  const total = first.total
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 1)
    throw new Error('Missing Jira history')
  const last = total === 1 ? first : await page(total - 1)
  if (
    last.total !== total ||
    last.startAt !== total - 1 ||
    !Array.isArray(last.values) ||
    last.values.length !== 1
  ) {
    throw new Error('Incomplete or changing Jira history')
  }
  const change = object(last.values[0])
  if (!Array.isArray(change.items)) throw new Error('Missing Jira changes')
  const statuses = change.items.map(object).filter((item) => item.fieldId === 'status')
  if (
    statuses.length !== 1 ||
    !matchesApprovalStatus('from', statuses[0]?.from, statuses[0]?.fromString) ||
    !matchesApprovalStatus('to', statuses[0]?.to, statuses[0]?.['toString'])
  ) {
    throw new Error('Expected a fresh configured status transition')
  }
  return {
    id: required(change.id, 'change ID'),
    created: required(change.created, 'change timestamp'),
    actor: required(object(change.author).accountId, 'transition author'),
  }
}
