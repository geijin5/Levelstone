import { defineConfig, devices } from "@playwright/test";

const PORT = 3500;

/**
 * End-to-end suite (replica-test). `npm run test:e2e` builds, then runs every spec against
 * `next start` on a fresh seeded database (scripts/e2e-server.mjs), in your installed Edge.
 * One worker: the dev database is single-connection, and auth rate limits are per IP.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [["list"], ["json", { outputFile: "e2e/.results/results.json" }]],
  outputDir: "e2e/.results/artifacts",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: process.env.BROWSER === "chrome" ? "chrome" : "msedge",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    timezoneId: "America/Chicago",
    locale: "en-US",
  },
  projects: [{ name: "edge", use: { ...devices["Desktop Edge"], channel: process.env.BROWSER === "chrome" ? "chrome" : "msedge" } }],
  webServer: {
    command: `node scripts/e2e-server.mjs ${PORT}`,
    url: `http://localhost:${PORT}/sign-in`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
