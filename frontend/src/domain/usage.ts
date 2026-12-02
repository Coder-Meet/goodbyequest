import type { ApiUsageSummary } from "@/api/schemas/usage";

export interface UsedOfLimit {
  used: number;
  limit: number;
}

/** A student's lifetime AI usage and the limits the server enforces. */
export interface Usage {
  /** In US dollars. `remaining` never goes below 0. */
  spend: UsedOfLimit & { remaining: number };
  chatThreads: UsedOfLimit;
  scheduleAiThreads: UsedOfLimit;
  messagesPerChatThread: number;
  messagesPerScheduleAiThread: number;
  /** Plain counts. The server also sends limits for these, but nothing enforces them. */
  chatMessages: number;
  scheduleAiMessages: number;
  tokens: { input: number; output: number };
  totalQueries: number;
}

export function normalizeUsage(raw: ApiUsageSummary): Usage {
  return {
    spend: { used: raw.total_spend_usd, limit: raw.spend_limit_usd, remaining: Math.max(0, raw.spend_remaining_usd) },
    chatThreads: { used: raw.chat_threads_used, limit: raw.chat_threads_limit },
    scheduleAiThreads: { used: raw.schedule_threads_used, limit: raw.schedule_threads_limit },
    messagesPerChatThread: raw.messages_per_thread_limit,
    messagesPerScheduleAiThread: raw.messages_per_schedule_limit,
    chatMessages: raw.chat_messages_used,
    scheduleAiMessages: raw.schedule_messages_used,
    tokens: { input: raw.total_input_tokens, output: raw.total_output_tokens },
    totalQueries: raw.total_queries,
  };
}
