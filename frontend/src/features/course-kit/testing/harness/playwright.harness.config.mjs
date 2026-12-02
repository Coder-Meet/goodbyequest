// The kit's own end-to-end run, against a demo build of its test page served on port 4382:
//   npx playwright test -c src/features/course-kit/testing/harness/playwright.harness.config.mjs
// It lives here because the package owns only this folder; e2e/ belongs to the pages. Desktop and a
// 360px phone, like the app's own config.
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, devices } from "@playwright/test";

// `E2E_PORT` moves it, as for the app's own run, so two checkouts can run side by side.
const PORT = Number(process.env.E2E_PORT ?? "4382");
const CONFIG = "src/features/course-kit/testing/harness/vite.harness.config.mjs";
const root = fileURLToPath(new URL("../../../../../", import.meta.url));

export default defineConfig({
  testDir: ".",
  testMatch: "harness.spec.mjs",
  fullyParallel: true,
  reporter: [["list"]],
  // Results next to the app's own, which git ignores; never inside src/.
  outputDir: `${root}test-results/course-kit-harness`,
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 780 } } },
  ],
  webServer: {
    command: `npx vite build --mode demo --logLevel warn --config ${CONFIG} && npx vite preview --mode demo --config ${CONFIG} --port ${PORT} --strictPort`,
    cwd: root,
    url: `http://localhost:${PORT}/src/features/course-kit/testing/harness/index.html`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
