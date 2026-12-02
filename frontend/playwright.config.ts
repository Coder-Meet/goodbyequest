import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the demo build (`npm run build:demo`), served by `vite preview`,
 * with the mock backend and fake sign-in of src/demo/. `E2E_PORT` picks the port, so several
 * checkouts can run side by side.
 */

const port = Number(process.env.E2E_PORT ?? "4173");
if (!Number.isInteger(port) || port <= 0) throw new Error(`E2E_PORT must be a port number, not "${process.env.E2E_PORT ?? ""}".`);
const isCi = process.env.CI !== undefined && process.env.CI !== "";

export default defineConfig({
  testDir: "./e2e",
  // Specs only: e2e/support/*.test.ts are Vitest unit tests of the helpers.
  testMatch: "**/*.spec.ts",
  // Refuses a missing or stale demo build.
  globalSetup: "./e2e/support/globalSetup.ts",
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
    // Students are in Waterloo, and the demo's dates are written for it. CI runners are on UTC,
    // which moved "Chat from 17 Nov" to 18 Nov; the unit tests pin the same zone (vitest.config.ts).
    timezoneId: "America/Toronto",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    // The narrowest width every page must work at (FRONTEND-MAP D8).
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 780 } } },
  ],
  webServer: {
    command: `npx vite preview --mode demo --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    // Never reuse: with several checkouts side by side, a server already on the port may be
    // another tree's. A busy port fails the run instead; pick a free one with E2E_PORT.
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
