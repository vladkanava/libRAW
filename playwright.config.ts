import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:4173/libRAW/',
    viewport: { width: 440, height: 956 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173/libRAW/', reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // WebKit (рушій Safari) — за запитом: WEBKIT=1 npx playwright test --project webkit
    ...(process.env.WEBKIT ? [{ name: 'webkit', use: { browserName: 'webkit' as const, launchOptions: {} } }] : []),
  ],
});
