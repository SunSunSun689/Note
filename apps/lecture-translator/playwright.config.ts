import { defineConfig } from '@playwright/test'

export default defineConfig({
    testDir: './e2e',
    use: { viewport: { width: 390, height: 844 } },
})
