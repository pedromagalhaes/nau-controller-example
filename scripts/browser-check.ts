import { constants, copyFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import checks from '../policy/browser/checks.json' with { type: 'json' }

export function browserCheck(target: string, ticket: string) {
  return checks.find((check) => check.target === target && check.ticket === ticket)
}

export function installBrowserCheck(root: string, target: string, ticket: string) {
  const check = browserCheck(target, ticket)
  if (!check) return
  const dir = join(root, 'e2e')
  if (!lstatSync(dir).isDirectory() || !/^[a-z0-9-]+\.spec\.ts$/.test(check.spec))
    throw new Error('Invalid browser check')
  copyFileSync(
    new URL('../policy/browser/' + check.spec, import.meta.url),
    join(dir, 'nau-' + check.spec),
    constants.COPYFILE_EXCL,
  )
}
