import type { ReviewedTests } from './repository-profile.ts'
export type RiskLevel = 'R0' | 'R1' | 'R2' | 'R3'

export interface Policy {
  reviewedTests?: ReviewedTests | undefined
  forbidUnlisted?: boolean
  forbidden: { paths: string[]; result: RiskLevel }
  externalResources: { addedLinePatterns: string[]; allowedOrigins: string[]; result: RiskLevel }
  contentLinks?: { paths: string[]; addedLinePattern: string; result: RiskLevel }
  protectedLines?: { patterns: string[]; result: RiskLevel }
  specialFiles?: { modes: string[]; result: RiskLevel }
  limits: { maxFilesChanged: number; maxLinesChanged: number; result: RiskLevel }
  weakenedTests: {
    patterns: string[]
    deletedTestFiles: boolean
    removedAssertions?: boolean
    snapshotChanges: string
    result: RiskLevel
  }
  levels: { R0: { paths: string[] }; R1: { paths: string[] } }
}

export interface FileChange {
  rawEntry?: string
  path: string
  oldPath?: string
  status: 'A' | 'M' | 'D' | 'R'
  added: number
  deleted: number
  addedLines: string[]
  deletedLines?: string[]
  mode?: string
}

const ruleCodes = [
  'forbidden_path',
  'special_file',
  'protected_line',
  'external_resource',
  'content_link',
  'weakened_check',
  'external_resource_multiline',
  'removed_assertion',
  'deleted_test',
  'snapshot_change',
  'file_limit',
  'line_limit',
  'unlisted_path',
  'unreviewed_expectation',
] as const

type RuleCode = (typeof ruleCodes)[number]

export function publicBlockRules(raw: string): RuleCode[] {
  let values: unknown
  try {
    values = JSON.parse(raw)
  } catch {
    throw new Error('Invalid R3 rules')
  }
  if (!Array.isArray(values) || !values.length || values.length > ruleCodes.length)
    throw new Error('Invalid R3 rules')
  const rules = ruleCodes.filter((code) => values.includes(code))
  if (rules.length !== values.length) throw new Error('Invalid R3 rules')
  return rules
}

export interface GateResult {
  blockedRules: RuleCode[]
  level: RiskLevel | null
  reasons: string[]
  files: string[]
  linesChanged: number
}

const ORDER: RiskLevel[] = ['R0', 'R1', 'R2', 'R3']
const TEST_FILE = [
  '**/__tests__/**',
  '**/*.spec.ts',
  '**/*.test.ts',
  '**/*.spec.tsx',
  '**/*.test.tsx',
  '**/*.spec.jsx',
  '**/*.test.jsx',
  '**/*.spec.js',
  '**/*.test.js',
  'e2e/**',
]
const ASSERTION = /\b(expect|assert)\s*[.(]/g

export function globToRegExp(glob: string): RegExp {
  let source = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!
    if (char === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        source += '(?:.*/)?'
        i += 2
      } else {
        source += '.*'
        i += 1
      }
    } else if (char === '*') {
      source += '[^/]*'
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}$`)
}

export function matchesAny(path: string, globs: string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path))
}

function max(a: RiskLevel, b: RiskLevel): RiskLevel {
  return ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b
}

function isAllowedOrigin(line: string, allowed: string[]): boolean {
  return allowed.some((origin) => line.includes(origin))
}

function countAssertions(lines: string[]): number {
  return lines.reduce((sum, line) => sum + (line.match(ASSERTION)?.length ?? 0), 0)
}

export function reviewedEntry(pair: ReviewedTests[string]) {
  return ':100644 100644 ' + pair.before + ' ' + pair.after + ' M'
}

export function evaluate(policy: Policy, changes: FileChange[]): GateResult {
  const files = changes.map((c) => c.path)
  const linesChanged = changes.reduce((sum, c) => sum + c.added + c.deleted, 0)
  if (changes.length === 0)
    return { level: null, blockedRules: [], reasons: ['no changes'], files, linesChanged }

  let level: RiskLevel = 'R0'
  const reasons: string[] = []
  const blocked = new Set<RuleCode>()
  const raise = (code: RuleCode | null, to: RiskLevel, reason: string) => {
    if (to === 'R3' && code) blocked.add(code)
    level = max(level, to)
    reasons.push(`${to}: ${reason}`)
  }

  const externalPatterns = policy.externalResources.addedLinePatterns.map((p) => new RegExp(p, 'i'))
  const weakenedPatterns = policy.weakenedTests.patterns.map((p) => new RegExp(p))
  const protectedPatterns = (policy.protectedLines?.patterns ?? []).map((p) => new RegExp(p, 'i'))
  const contentLink = policy.contentLinks
    ? new RegExp(policy.contentLinks.addedLinePattern, 'i')
    : null

  for (const change of changes) {
    const paths = change.oldPath ? [change.path, change.oldPath] : [change.path]

    for (const path of paths) {
      if (matchesAny(path, policy.forbidden.paths)) {
        raise('forbidden_path', policy.forbidden.result, `forbidden path ${path}`)
      }
    }

    if (policy.reviewedTests && Object.hasOwn(policy.reviewedTests, change.path)) {
      const pair = policy.reviewedTests[change.path]!
      if (change.status !== 'M' || change.oldPath || change.rawEntry !== reviewedEntry(pair)) {
        raise('unreviewed_expectation', 'R3', 'Test change does not match the reviewed revision')
      } else {
        raise(null, 'R2', 'Reviewed test expectation requires human review')
      }
    }

    if (policy.specialFiles && change.mode && policy.specialFiles.modes.includes(change.mode)) {
      raise('special_file', policy.specialFiles.result, `symlink or submodule: ${change.path}`)
    }

    if (policy.protectedLines) {
      const touched = [...change.addedLines, ...(change.deletedLines ?? [])].find((line) =>
        protectedPatterns.some((p) => p.test(line)),
      )
      if (touched) {
        raise(
          'protected_line',
          policy.protectedLines.result,
          `security control changed in ${change.path}: ${touched.trim()}`,
        )
      }
    }

    let externalFound = false
    for (const line of change.addedLines) {
      if (
        externalPatterns.some((p) => p.test(line)) &&
        !isAllowedOrigin(line, policy.externalResources.allowedOrigins)
      ) {
        externalFound = true
        raise(
          'external_resource',
          policy.externalResources.result,
          `external resource in ${change.path}: ${line.trim()}`,
        )
      }
      if (
        contentLink &&
        policy.contentLinks &&
        matchesAny(change.path, policy.contentLinks.paths) &&
        contentLink.test(line)
      ) {
        raise(
          'content_link',
          policy.contentLinks.result,
          `content link changed in ${change.path}: ${line.trim()}`,
        )
      }
      if (weakenedPatterns.some((p) => p.test(line))) {
        raise(
          'weakened_check',
          policy.weakenedTests.result,
          `weakened test or check in ${change.path}: ${line.trim()}`,
        )
      }
    }

    // Tags split over several lines only match once the added lines are joined.
    const joined = change.addedLines.join(' ').replace(/\s+/g, ' ')
    const joinedMatch = externalFound
      ? null
      : externalPatterns.map((p) => p.exec(joined)).find(Boolean)
    if (joinedMatch && !isAllowedOrigin(joined, policy.externalResources.allowedOrigins)) {
      raise(
        'external_resource_multiline',
        policy.externalResources.result,
        `external resource across lines in ${change.path}: ${joinedMatch[0].trim()}`,
      )
    }

    if (
      policy.weakenedTests.removedAssertions &&
      change.status !== 'D' &&
      matchesAny(change.path, TEST_FILE)
    ) {
      const removed = countAssertions(change.deletedLines ?? [])
      const added = countAssertions(change.addedLines)
      if (removed > added) {
        raise(
          'removed_assertion',
          policy.weakenedTests.result,
          `${removed - added} assertion(s) removed in ${change.path}`,
        )
      }
    }

    if (
      policy.weakenedTests.deletedTestFiles &&
      change.status === 'D' &&
      matchesAny(change.path, TEST_FILE)
    ) {
      raise('deleted_test', policy.weakenedTests.result, `test file deleted: ${change.path}`)
    }

    if (matchesAny(change.path, [policy.weakenedTests.snapshotChanges])) {
      raise('snapshot_change', policy.weakenedTests.result, `snapshot changed: ${change.path}`)
    }
  }

  if (changes.length > policy.limits.maxFilesChanged) {
    raise(
      'file_limit',
      policy.limits.result,
      `${changes.length} files changed (limit ${policy.limits.maxFilesChanged})`,
    )
  }
  if (linesChanged > policy.limits.maxLinesChanged) {
    raise(
      'line_limit',
      policy.limits.result,
      `${linesChanged} lines changed (limit ${policy.limits.maxLinesChanged})`,
    )
  }

  const allPaths = changes.flatMap((c) => (c.oldPath ? [c.path, c.oldPath] : [c.path]))
  const r0 = policy.levels.R0.paths
  const r1 = [...policy.levels.R0.paths, ...policy.levels.R1.paths]
  if (!allPaths.every((p) => matchesAny(p, r0))) {
    const outside = allPaths.filter((p) => !matchesAny(p, r1))
    if (outside.length > 0)
      raise(
        'unlisted_path',
        policy.forbidUnlisted ? 'R3' : 'R2',
        `outside allowed paths: ${outside.join(', ')}`,
      )
    else raise(null, 'R1', 'code change in allowed paths')
  }

  return {
    level,
    reasons,
    files,
    linesChanged,
    blockedRules: ruleCodes.filter((code) => blocked.has(code)),
  }
}

export function parseNameStatus(output: string): Pick<FileChange, 'path' | 'oldPath' | 'status'>[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [code = '', first = '', second] = line.split('\t')
      const status = code.charAt(0) as FileChange['status']
      return status === 'R' && second
        ? { status, path: second, oldPath: first }
        : { status, path: first }
    })
}

export function parseRawModes(output: string): Map<string, string> {
  const modes = new Map<string, string>()
  for (const line of output.split('\n').filter(Boolean)) {
    const [meta = '', path = ''] = line.split('\t')
    const newMode = meta.split(' ')[1]
    if (path && newMode) modes.set(path, newMode)
  }
  return modes
}

export function parseNumstat(output: string): Map<string, { added: number; deleted: number }> {
  const stats = new Map<string, { added: number; deleted: number }>()
  for (const line of output.split('\n').filter(Boolean)) {
    const [added = '0', deleted = '0', ...rest] = line.split('\t')
    const path = rest[rest.length - 1] ?? ''
    stats.set(path, {
      added: added === '-' ? 0 : Number(added),
      deleted: deleted === '-' ? 0 : Number(deleted),
    })
  }
  return stats
}

export interface DiffLines {
  added: Map<string, string[]>
  deleted: Map<string, string[]>
}

export function parseDiffLines(diff: string): DiffLines {
  const added = new Map<string, string[]>()
  const deleted = new Map<string, string[]>()
  let inHeader = false
  let oldPath: string | null = null
  let newPath: string | null = null
  const owner = () => newPath ?? oldPath
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHeader = true
      oldPath = null
      newPath = null
    } else if (inHeader && line.startsWith('--- ')) {
      oldPath = line === '--- /dev/null' ? null : line.replace(/^--- a\//, '')
    } else if (inHeader && line.startsWith('+++ ')) {
      newPath = line === '+++ /dev/null' ? null : line.replace(/^\+\+\+ b\//, '')
      if (newPath) added.set(newPath, [])
      const path = owner()
      if (path && !deleted.has(path)) deleted.set(path, [])
    } else if (line.startsWith('@@')) {
      inHeader = false
    } else if (!inHeader && line.startsWith('+') && newPath) {
      added.get(newPath)!.push(line.slice(1))
    } else if (!inHeader && line.startsWith('-') && owner()) {
      deleted.get(owner()!)!.push(line.slice(1))
    }
  }
  return { added, deleted }
}

export function parseAddedLines(diff: string): Map<string, string[]> {
  return parseDiffLines(diff).added
}
