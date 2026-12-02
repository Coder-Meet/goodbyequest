import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

// Students are in Toronto, and CI runs in UTC. One zone everywhere, and not UTC, so a test that
// reads a server time as local time fails on every machine instead of only on some. The worker
// processes inherit it.
process.env.TZ = "America/Toronto";

export default defineConfig((env) =>
  mergeConfig(
    viteConfig(env),
    defineConfig({
      test: {
        // restoreMocks undoes vi.spyOn; clearMocks also empties the call history of vi.fn() mocks.
        clearMocks: true,
        restoreMocks: true,
        projects: [
          {
            extends: true,
            test: {
              name: "app",
              environment: "jsdom",
              setupFiles: ["./src/test/setup.ts"],
              include: ["src/**/*.test.{ts,tsx}"],
              // Page tests mount the whole app (router, shell, page, demo backend), and a file's first test
              // pays for its first import of the page. Under coverage on a loaded machine that import
              // alone took more than 15 s (the tour, sidebar and page tests, rehearsal fixes 2026-11-27)
              // while doing nothing wrong; a hang still fails.
              testTimeout: 30_000,
            },
          },
          {
            // The build scripts, static files and e2e helpers, which run in Node and need no DOM.
            extends: true,
            test: {
              name: "tooling",
              environment: "node",
              include: ["scripts/**/*.test.ts", "e2e/support/**/*.test.ts"],
            },
          },
        ],
        coverage: {
          provider: "v8",
          include: ["src/**/*.{ts,tsx}"],
          exclude: [
            "src/**/*.test.{ts,tsx}",
            "src/test/**",
            "src/demo/fixtures/**",
            "src/vite-env.d.ts",
            // Stock shadcn primitives.
            "src/components/ui/**",
            // Browser bootstrap; covered by the Playwright smoke test, not by unit tests.
            "src/main.tsx",
          ],
          reporter: ["text-summary", "html", "json-summary"],
          // Targets from FRONTEND-MAP 5.11. `npm run test:coverage` enforces them, and CI runs it as
          // a hard gate (WP-90).
          thresholds: {
            lines: 70,
            "src/api/**": { lines: 90 },
            "src/domain/**": { lines: 90 },
            "src/features/*/lib/**": { lines: 90 },
          },
        },
      },
    }),
  ),
);
