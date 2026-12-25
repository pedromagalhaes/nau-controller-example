import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['scripts/__tests__/platform-setup.ts'],
    environment: 'node',
    include: ['scripts/**/__tests__/*.spec.ts'],
  },
})
