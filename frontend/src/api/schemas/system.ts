import { z } from "zod";

/** Body of GET /health. The app does not call it; the contract test holds its fixture to it. */
export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded", "unknown"]).catch("unknown"),
  agent_ready: z.boolean(),
  db_connected: z.boolean(),
  api_pool: z.object({
    total_keys: z.number().int(),
    cache_entries: z.number().int(),
    cache_stale_seconds: z.number(),
    // The backend's rework replaces the per-key map with a count of keys still in use; both shapes parse.
    keys: z.record(z.object({ calls_last_60s: z.number().int(), remaining: z.number().int() })).optional(),
    live_keys: z.number().int().optional(),
  }),
});
