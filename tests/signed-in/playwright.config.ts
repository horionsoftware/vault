import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: '.', timeout: 480_000, expect: { timeout: 30_000 }, outputDir: '../../test-results' })
