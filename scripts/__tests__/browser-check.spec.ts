import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { browserCheck, installBrowserCheck } from '../browser-check.ts'

it('adds a controller-owned test only for the reviewed pair and never overwrites target tests', () => {
  const root = mkdtempSync(join(tmpdir(), 'browser-check-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const target = 'nau-web-example-react'
  expect(browserCheck('nau-web-example-vue', 'NAU-13')).toBeUndefined()
  expect(browserCheck(target, 'NAU-130')).toBeUndefined()
  mkdirSync(join(root, 'e2e'))
  const install = () => installBrowserCheck(root, target, 'NAU-13')
  install()
  expect(readFileSync(join(root, 'e2e/nau-catalogue-hint.spec.ts'), 'utf8')).toContain(
    'Try Ink pen',
  )
  expect(install).toThrow(/EEXIST/)
  mkdirSync(join(root, 'other'))
  symlinkSync(join(root, 'e2e'), join(root, 'other/e2e'))
  expect(() => installBrowserCheck(join(root, 'other'), target, 'NAU-13')).toThrow(
    'Invalid browser check',
  )
})

it('uses the same hint check for the paired Vue and React tickets only', () => {
  const vue = browserCheck('nau-web-example-vue', 'NAU-14')
  const react = browserCheck('nau-web-example-react', 'NAU-13')
  expect(vue?.spec).toBe('catalogue-hint.spec.ts')
  expect(vue?.spec).toBe(react?.spec)
  expect(vue?.coverage).toBe(react?.coverage)
  expect(browserCheck('nau-web-example-react', 'NAU-14')).toBeUndefined()
  expect(browserCheck('nau-web-example-vue', 'NAU-12')).toBeUndefined()
})

it('installs the basket scenarios only for the Vue basket ticket', () => {
  const root = mkdtempSync(join(tmpdir(), 'basket-check-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'e2e'))
  installBrowserCheck(root, 'nau-web-example-vue', 'NAU-15')
  const spec = readFileSync(join(root, 'e2e/nau-catalogue-basket.spec.ts'), 'utf8')
  expect(spec).toContain('Decrease Graph paper')
  expect(spec).toContain('Empty basket')
  expect(browserCheck('nau-web-example-react', 'NAU-15')).toBeUndefined()
})
