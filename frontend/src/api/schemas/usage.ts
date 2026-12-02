import { z } from "zod";

/** Body of GET /api/chat/usage. */
export const usageSummarySchema = z.object({
  /** Lifetime spend. */
  total_spend_usd: z.number(),
  spend_limit_usd: z.number(),
  spend_remaining_usd: z.number(),
  total_input_tokens: z.number().int(),
  total_output_tokens: z.number().int(),
  total_queries: z.number().int(),
  chat_threads_used: z.number().int(),
  chat_threads_limit: z.number().int(),
  schedule_threads_used: z.number().int(),
  schedule_threads_limit: z.number().int(),
  messages_per_thread_limit: z.number().int(),
  messages_per_schedule_limit: z.number().int(),
  chat_messages_used: z.number().int(),
  /** Display only: nothing on the server enforces it. */
  chat_messages_limit: z.number().int(),
  schedule_messages_used: z.number().int(),
  /** Display only: nothing on the server enforces it. */
  schedule_messages_limit: z.number().int(),
});
export type ApiUsageSummary = z.infer<typeof usageSummarySchema>;
