import { defineConfig } from "@playwright/test";

/** Whole journeys, in a real browser and against real servers. They need the ClickHouse of `pnpm dev:db`. */
export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.results",
  globalSetup: "./e2e/setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A test that only passes the second time is broken.
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    // The Chrome of the machine: GitHub's have one, and there is nothing to download.
    channel: "chrome",
    httpCredentials: { username: "admin", password: "admin" },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
