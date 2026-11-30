import { defineConfig, devices } from "@playwright/test";

const reuseExistingServer = !process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "pnpm --filter @osbre/api dev",
      url: "http://localhost:5000/livez",
      reuseExistingServer,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @osbre/web dev",
      url: "http://localhost:3000/sign-in",
      reuseExistingServer,
      timeout: 120_000,
    },
  ],
});
