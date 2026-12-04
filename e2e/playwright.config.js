// The app on an iPhone: WebKit at its size, against a server with the development seed on an empty database, which
// `make e2e` creates first. It runs only locally, not in CI.
import { defineConfig, devices } from '@playwright/test';

const port = 8081;

export default defineConfig({
  testDir: '.',
  // The README's screenshots are taken only by `make screenshots`.
  testIgnore: process.env.SCREENSHOTS ? [] : ['screenshots.spec.js'],
  // The tests share one database, so they run one after the other.
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'github' : 'list',
  use: { ...devices['iPhone 15'], baseURL: `http://localhost:${port}`, locale: 'de-CH', trace: 'retain-on-failure' },
  webServer: {
    command: 'go run ./app',
    cwd: '..',
    url: `http://localhost:${port}/healthz`,
    timeout: 120_000,
    env: {
      ZETTELI_ADDR: `:${port}`,
      ZETTELI_DEV_SEED: 'dev/seed.sql',
      ZETTELI_NO_FETCH: '1',
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://zetteli_app:zetteli@localhost:5433/zetteli_e2e',
    },
  },
});
