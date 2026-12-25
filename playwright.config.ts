import { defineConfig } from '@playwright/test'

const production = process.env.TEST_CLOUDFLARE === '1'
const baseURL = production ? 'http://127.0.0.1:18737' : 'http://127.0.0.1:5173'
export default defineConfig({
  testDir: 'tests',
  use: { baseURL },
  webServer: {
    command: production
      ? 'npm run build && wrangler dev --local --ip 127.0.0.1 --port 18737 --show-interactive-dev-session=false'
      : 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: !production && !process.env.CI,
    env: { WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', viewport: { width: 1366, height: 844 } } },
    { name: 'webkit', use: { browserName: 'webkit', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } }
  ],
})
