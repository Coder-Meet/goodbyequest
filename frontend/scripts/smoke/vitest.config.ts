import { defineConfig } from "vitest/config";

// Separate from the main config on purpose: `npm test` must never call the live site.
// Run with `npm run smoke:prod`; point it elsewhere with SMOKE_BASE_URL.
export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/smoke/*.smoke.ts"],
    testTimeout: 30_000,
    retry: 1,
  },
});
