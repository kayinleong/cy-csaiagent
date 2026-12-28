// The repo vitest config only includes src/, tests/, app/ and scripts/. This config lets the
// claim-folder tests run: npx vitest run --config .planning/quick/quick-kayinleong-116/cleanup-data.vitest.config.ts
import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  root: path.resolve(__dirname, '../../..'),
  test: {
    environment: 'node',
    include: ['.planning/quick/quick-kayinleong-116/**/*.test.ts'],
    globals: false,
  },
  resolve: { alias: { '@': path.resolve(__dirname, '../../..') } },
})
