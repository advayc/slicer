import { defineConfig } from '@playwright/test'

const baseURL = process.env.STRATA_TEST_ORIGIN ?? 'http://127.0.0.1:5283'
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 120000,
  expect: { timeout: 15000 },
  reporter: 'list',
  use: {
    baseURL,
    screenshot: 'only-on-failure',
    // Collect DOM and network diagnostics without recording every frame
    // of a moving 3D canvas on machines using software rendering.
    trace: { mode: 'retain-on-failure', screenshots: false },
  },
  projects: [
    {
      name: 'chrome',
      use: {
        browserName: 'chromium',
        channel: process.env.CHROME_CHANNEL ?? 'chrome',
        launchOptions: { args: ['--enable-unsafe-swiftshader'] },
        viewport: { width: 1366, height: 832 },
      },
    },
    {
      name: 'webkit',
      use: { browserName: 'webkit', viewport: { width: 1280, height: 720 } },
    },
    {
      name: 'firefox',
      timeout: 240000,
      use: { browserName: 'firefox', viewport: { width: 1344, height: 840 } },
      // Firefox does not support Playwright's isMobile emulation.
      grepInvert: /touch layout/,
    },
  ],
  webServer: process.env.STRATA_TEST_ORIGIN
    ? undefined
    : {
        command: 'npm run preview -- --host 127.0.0.1 --port 5283 --strictPort',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 90000,
      },
})
