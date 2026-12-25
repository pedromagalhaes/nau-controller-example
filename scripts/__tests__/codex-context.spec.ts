import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkSummary, runTool, tools } from '../workspace-tools.ts'

it('reads inclusive ranges with byte limits and preserves the file protections', ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'nau-lines-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'demo')
  const read = (startLine: string, endLine: string, path = 'demo') =>
    runTool(root, [], 'read', { path, startLine, endLine })
  expect(tools.find((t) => t.name === 'read')?.inputSchema.required).toEqual([
    'path',
    'startLine',
    'endLine',
  ])
  writeFileSync(file, 'one\r\ntwo\r\nthree')
  expect(read('2', '2')).toBe('two\r\n[Continue at line 3]')
  expect(read('2', '4')).toBe('two\r\nthree')
  expect(read('4', '4')).toBe('[End of file]')
  for (const [a, b] of [
    ['1', '121'],
    ['0', '2'],
    ['2', '1'],
    ['1.5', '2'],
    ['1', '1e2'],
  ] as const)
    expect(() => read(a, b)).toThrow('Invalid line')
  symlinkSync(file, join(root, 'link'))
  for (const path of ['link', '../demo', '.git/config'])
    expect(() => read('1', '1', path)).toThrow('Invalid project path')
  writeFileSync(file, 'é'.repeat(4095) + '\nabc')
  expect(read('1', '2')).toBe('é'.repeat(4095) + '\n[Continue at line 2]')
  expect(read('2', '2')).toBe('abc')
  writeFileSync(file, 'x'.repeat(9000))
  expect(read('1', '1')).toBe('[Line exceeds 8192 bytes]')
  writeFileSync(file, 'x'.repeat(262145))
  expect(() => read('1', '1')).toThrow('Unsupported operation')
})

it('keeps only successful status and bounds failure details without hiding failures', () => {
  expect(JSON.parse(checkSummary(0, 'large output', 'warnings'))).toEqual({ status: 0 })
  expect(JSON.parse(checkSummary(null, '', 'interrupted'))).toEqual({
    status: null,
    output: 'interrupted',
  })
  const result = JSON.parse(
    checkSummary(
      1,
      'noise\n'.repeat(1000) + 'Error: bad subtotal\n' + 'noise\n'.repeat(1000),
      '1 failed',
    ),
  )
  expect(result.status).toBe(1)
  expect(result.truncated).toBe(true)
  expect(result.output).toContain('Error: bad subtotal')
  expect(result.output).toContain('1 failed')
  expect(result.output.length).toBeLessThanOrEqual(2048)
})
