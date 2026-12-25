import { vi } from 'vitest'

// Keep regression cases independent of the installed platform.
vi.mock('../platform.ts', async (original) => {
  const { parsePlatform } = await original<typeof import('../platform.ts')>()
  const { readFileSync } = await import('node:fs')
  return {
    parsePlatform,
    platform: parsePlatform(readFileSync('scripts/__tests__/fixtures/nau.platform.yml', 'utf8')),
  }
})
