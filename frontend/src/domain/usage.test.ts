import { describe, expect, it } from "vitest";
import { usageSummarySchema } from "@/api/schemas/usage";
import usage from "@/demo/fixtures/authed/chat-usage.json";
import { normalizeUsage } from "./usage";

describe("normalizeUsage", () => {
  it("groups the numbers and keeps only the limits the server enforces", () => {
    const raw = usageSummarySchema.parse(usage);
    expect(normalizeUsage(raw)).toEqual({
      spend: { used: raw.total_spend_usd, limit: raw.spend_limit_usd, remaining: raw.spend_remaining_usd },
      chatThreads: { used: raw.chat_threads_used, limit: raw.chat_threads_limit },
      scheduleAiThreads: { used: raw.schedule_threads_used, limit: raw.schedule_threads_limit },
      messagesPerChatThread: 15,
      messagesPerScheduleAiThread: 20,
      chatMessages: raw.chat_messages_used,
      scheduleAiMessages: raw.schedule_messages_used,
      tokens: { input: raw.total_input_tokens, output: raw.total_output_tokens },
      totalQueries: raw.total_queries,
    });
  });

  it("never reports negative money left", () => {
    const raw = usageSummarySchema.parse({ ...usage, spend_remaining_usd: -0.0012 });
    expect(normalizeUsage(raw).spend.remaining).toBe(0);
  });
});
