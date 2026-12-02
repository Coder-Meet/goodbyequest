import { usageOf } from "../ai";
import type { RawTurnStatus } from "../contract";
import type { DemoDb, ThreadRow, ThreadType } from "../db";
import type { HandlerContext } from "./context";
import { BackendError } from "./http";

/** coursematch/api/usage.py. */
export const LIMITS = {
  chatThreads: 30,
  scheduleAiThreads: 30,
  chatMessagesPerThread: 15,
  scheduleAiMessagesPerThread: 20,
  spendUsd: 5,
  /** Shown by GET /api/chat/usage; nothing enforces them. */
  displayedChatMessages: 150,
  displayedScheduleMessages: 250,
} as const;

const messageLimit = (type: ThreadType) => (type === "chat" ? LIMITS.chatMessagesPerThread : LIMITS.scheduleAiMessagesPerThread);
const threadLimit = (type: ThreadType) => (type === "chat" ? LIMITS.chatThreads : LIMITS.scheduleAiThreads);
/** Python's `round(value, 4)`, as the usage figures are sent. */
export const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/** `check_spending_limit`. The message names a contact address the rest of the product does not use (claim X9). */
export function checkSpending(db: DemoDb): void {
  const spend = db.account.usage.spendUsd;
  if (spend < LIMITS.spendUsd) return;
  throw new BackendError(429, {
    error: "ai_spending_limit",
    message: "You've reached the $5.00 AI usage limit. Contact coursematch.feedback@gmail.com to get your limit increased.",
    total_spend: round4(spend),
    limit: LIMITS.spendUsd,
  });
}

/** `check_thread_count_limit`. */
export function checkThreadCount(db: DemoDb, type: ThreadType): void {
  const used = db.account.threads.filter((thread) => thread.type === type).length;
  const limit = threadLimit(type);
  if (used < limit) return;
  throw new BackendError(429, {
    error: "thread_count_limit",
    message: `You've reached the ${limit}-conversation limit. Delete an old conversation to start a new one.`,
    threads_used: used,
    limit,
  });
}

/**
 * A locked thread, then `check_thread_message_limit`. The two endpoints word the locked message
 * differently, and chat always quotes its own limit of 15. The limit checked is the thread's own
 * type's: chat passes `thread.thread_type`, and Schedule AI passes "schedule_ai" for threads that
 * belong to a schedule, which only Schedule AI threads do.
 */
export function checkThreadOpen(db: DemoDb, thread: ThreadRow, endpoint: "chat" | "scheduleAi"): void {
  if (thread.isLocked) {
    const message =
      endpoint === "chat"
        ? `This conversation has reached its ${LIMITS.chatMessagesPerThread}-message limit. Please start a new chat to continue.`
        : `This conversation has reached its ${LIMITS.scheduleAiMessagesPerThread}-message limit. Please start a new AI chat.`;
    throw new BackendError(429, { error: "thread_locked", message });
  }
  const used = db.userMessageCount(thread.id);
  const limit = messageLimit(thread.type);
  if (used < limit) return;
  throw new BackendError(429, {
    error: "thread_message_limit",
    message: `This conversation has reached its ${limit}-message limit. Please start a new chat to continue.`,
    messages_used: used,
    limit,
  });
}

/** `record_usage`: one query, its tokens and its cost. */
export function recordUsage(db: DemoDb, message: string, answer: string): void {
  const { inputTokens, outputTokens, costUsd } = usageOf(message, answer);
  const usage = db.account.usage;
  usage.spendUsd += costUsd;
  usage.inputTokens += inputTokens;
  usage.outputTokens += outputTokens;
  usage.queries += 1;
}

/** Locks the thread once its user messages reach `limit`. Returns whether it is locked now. */
export function lockIfFull(db: DemoDb, thread: ThreadRow, limit: number): boolean {
  const full = db.userMessageCount(thread.id) >= limit;
  if (full && !thread.isLocked) {
    thread.isLocked = true;
    thread.updatedAt = db.nowMicros();
  }
  return full;
}

/** The reworked backend's sentence for a turn that hit its 45 s deadline (rag/deadline.py, AGENT_TIMEOUT_MESSAGE). */
export const AGENT_TIMEOUT_REPLY = "Sorry, this took too long to answer, so I stopped. Please try again in a moment; a shorter or more specific question usually helps.";

/**
 * How the scenario ends this AI turn, as the reworked backend reports it (`status`): in
 * `firstFails` and `firstTimesOut` the first turn of each kind since the backend started fails, and
 * in `stepLimit` every chat turn stops at the step limit with its answer. Schedule AI has no step limit.
 */
export function scenarioTurnStatus(context: HandlerContext, db: DemoDb, kind: "chat" | "scheduleAi"): RawTurnStatus {
  const first = db.aiTurns[kind] === 0;
  db.aiTurns[kind] += 1;
  switch (context.profile().aiTurns) {
    case "firstFails":
      return first ? "error" : "ok";
    case "firstTimesOut":
      return first ? "timeout" : "ok";
    case "stepLimit":
      return kind === "chat" ? "step_limit" : "ok";
    case "answered":
      return "ok";
  }
}
