import { z } from "zod";

const watchlistItemSchema = z.object({
  /** Watchlist row id: what delete and notify take. */
  id: z.number().int(),
  /** The Quest class number. */
  section_id: z.number().int(),
  course_id: z.string(),
  course_title: z.string().nullable(),
  /** Null when the section no longer exists for the term. */
  section_code: z.string().nullable(),
  professor: z.string().nullable(),
  day_pattern: z.string().nullable(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  location: z.string().nullable(),
  /** The stored copy as of its last refresh; 0/0 when unknown. */
  seats_current: z.number().int(),
  seats_capacity: z.number().int(),
  /**
   * The server's own seat status. It calls an unknown 0/0 section "available", so the UI derives
   * the status from the two numbers instead (`seatStatus`).
   */
  status: z.enum(["available", "low", "full", "unknown"]).catch("unknown"),
  notify_enabled: z.boolean(),
  /** Set when the alert email went out; the server then switches `notify_enabled` off. */
  last_notified_at: z.string().nullable(),
});
export type ApiWatchlistItem = z.infer<typeof watchlistItemSchema>;

/** Body of GET /api/watchlist. */
export const watchlistResponseSchema = z.array(watchlistItemSchema);

/** Body of POST /api/watchlist. */
export const watchlistAddResponseSchema = z.object({ added: z.boolean() });

/** Body of POST /api/watchlist/{id}/notify. */
export const notifyToggleResponseSchema = z.object({
  id: z.number().int(),
  notify_enabled: z.boolean(),
});
