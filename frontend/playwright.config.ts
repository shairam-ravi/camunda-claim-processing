import { defineConfig, devices } from '@playwright/test';

// One smoke test against the real stack (TESTING.md). Precondition:
//   docker compose -f infra/docker-compose.yml up -d
// Playwright then starts the backend (demo profile) and the Vite dev server, or reuses running ones.
const mvnw = process.platform === 'win32' ? '.\\mvnw.cmd' : './mvnw';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 45_000 }, // async tasks + 5 s polling + one lost-job redelivery (30 s job timeout, DEC-18)
  workers: 1,
  // In CI, also annotate failures on the pull request.
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `${mvnw} -q spring-boot:run -Dspring-boot.run.profiles=demo`,
      cwd: '../backend',
      url: 'http://127.0.0.1:8081/api/users',
      timeout: 240_000,
      reuseExistingServer: true,
      // In CI the backend's log goes into the job output, so a failure can be traced.
      stdout: process.env.CI ? 'pipe' : 'ignore',
    },
    {
      command: 'npm run dev -- --strictPort',
      url: 'http://localhost:5173',
      timeout: 60_000,
      reuseExistingServer: true,
    },
  ],
});
