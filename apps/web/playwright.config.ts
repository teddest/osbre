import { defineConfig, devices } from "@playwright/test";

const reuseExistingServer = !process.env.CI;
const apiOrigin = process.env.PLAYWRIGHT_API_URL ?? "http://localhost:5000";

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
      url: new URL("/livez", apiOrigin).toString(),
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
