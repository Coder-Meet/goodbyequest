import { isApiError, userMessage } from "@/api";
import type { UnansweredReason } from "@/domain/aiTurn";

/**
 * What went wrong with an AI request, in the terms the screen needs (CH-19 to CH-23, AI-17 to AI-19).
 * Callers branch on `kind`, never on the message (map D4). Limits keep the server's own sentence,
 * which is written for students; everything else gets ours.
 */

export type AiLimit =
  /** The thread just reached its message limit (15 chat, 20 Schedule AI). */
  | "threadMessages"
  /** The thread was already full when it was opened. */
  | "threadLocked"
  /** 30 threads of this kind. */
  | "threadCount"
  /** The $5.00 AI budget is spent. */
  | "budget"
  /** A usage limit the app has no specific words for. */
  | "other";

export type AiFailure =
  | { kind: "limit"; limit: AiLimit; message: string }
  /** A real rate limit: a 429 with Retry-After (CH-20). */
  | { kind: "rateLimited" }
  /** Out of time, after the thread was checked for a late answer (CH-21). */
  | { kind: "timeout" }
  /** The server stopped the turn at its own deadline and said so (`status: "timeout"`); it stored the turn unanswered. */
  | { kind: "deadline" }
  /** The server failed (5xx), or the assistant is still loading (`status: "not_ready"`); for Schedule AI the BE-01 shape (AI-19). */
  | { kind: "unavailable" }
  /** Anything else: the connection, an answer that made no sense (CH-22), or a turn the server reports failed (`status: "error"`). */
  | { kind: "error" };

const LIMIT_CODES: ReadonlyMap<string, AiLimit> = new Map([
  ["thread_message_limit", "threadMessages"],
  ["thread_locked", "threadLocked"],
  ["thread_count_limit", "threadCount"],
  ["ai_spending_limit", "budget"],
]);

export function classifyAiFailure(error: unknown): AiFailure {
  if (!isApiError(error)) return { kind: "error" };
  switch (error.kind) {
    case "quota":
      return { kind: "limit", limit: LIMIT_CODES.get(error.code ?? "") ?? "other", message: userMessage(error) };
    case "rate_limited":
      return { kind: "rateLimited" };
    case "timeout":
      return { kind: "timeout" };
    case "server":
      return { kind: "unavailable" };
    default:
      return { kind: "error" };
  }
}

/**
 * A turn the server answered without an answer: HTTP 200 with `status` "timeout", "error" or
 * "not_ready". It is a failure like any other, never an AI message: the designed row, Retry, and
 * the message back in the box.
 */
export function unansweredFailure(reason: UnansweredReason | "notReady"): AiFailure {
  switch (reason) {
    case "timeout":
      return { kind: "deadline" };
    case "error":
      return { kind: "error" };
    case "notReady":
      return { kind: "unavailable" };
  }
}
