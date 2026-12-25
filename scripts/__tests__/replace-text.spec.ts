import { expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, linkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runTool } from '../workspace-tools.ts'

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'nau-edit-'))
  const path = 'src/i18n/pt.json'
  const file = join(root, path)
  const write = (content: string) => runTool(root, [], 'write', { path, content })
  const replace = (before: string, after: string) =>
    runTool(root, [], 'replace_text', { path, before, after })
  return { root, file, write, replace }
}

it('edits just one localized value and preserves indentation, CRLF and literal replacement characters', ({
  onTestFinished,
}) => {
  const { root, file, write, replace } = workspace()
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const prefix = '{\r\n  "runs": { "empty": "'
  const suffix = '" },\r\n  "other": "Nenhuma execução."\r\n}\r\n'
  write(prefix + 'Nenhuma execução.' + suffix)
  const newText = 'Nenhuma execução. Experimenta limpar os filtros. $& $1'
  expect(replace('"empty": "Nenhuma execução."', '"empty": "' + newText + '"')).toBe('Replaced')
  expect(readFileSync(file, 'utf8')).toBe(prefix + newText + suffix)
})

it('leaves files intact for ambiguous, stale, invalid and oversized edits', ({
  onTestFinished,
}) => {
  const { root, file, write, replace } = workspace()
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  expect(() => replace('a', 'b')).toThrow('Invalid replacement')
  const original = '{"key":"aaa","other":"aaa"}'
  write(original)
  for (const [before, after] of [
    ['', 'x'],
    ['aaa', 'x'],
    ['missing', 'x'],
    ['key', 'key'],
    ['key', '"'],
    ['key', 'é'.repeat(131072)],
    ['key', '\u0000'],
  ] as const) {
    expect(() => replace(before, after)).toThrow(/Invalid .*replacement|Expected one match/)
    expect(readFileSync(file, 'utf8')).toBe(original)
  }
  write('{"key":"aaa"}')
  expect(() => replace('aa', 'x')).toThrow('Expected one match')
  writeFileSync(file, Buffer.from([0xff, 0x61]))
  expect(() => replace('a', 'b')).toThrow('Invalid text file')
  write(original)
  linkSync(file, join(root, 'other.json'))
  expect(() => replace('key', 'new')).toThrow('Invalid replacement')
  expect(readFileSync(file, 'utf8')).toBe(original)
})
