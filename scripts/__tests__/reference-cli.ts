import { readFileSync, writeFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'

// Child processes read the platform beside their scripts, outside Vitest's module mocks.
export function referenceCli(
  name: 'jira-delivery' | 'jira-sync' | 'gate',
  profile: 'advisory' | 'assisted' = 'advisory',
) {
  const dir = mkdtempSync(join(tmpdir(), 'reference-cli-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  for (const folder of ['scripts', 'policy']) {
    cpSync(folder, join(dir, folder), { recursive: true })
  }
  const fixture = readFileSync('scripts/__tests__/fixtures/nau.platform.yml', 'utf8')
  writeFileSync(
    join(dir, 'nau.platform.yml'),
    fixture.replace('profile: advisory', 'profile: ' + profile),
  )
  return join(dir, 'scripts', name + '-cli.ts')
}
