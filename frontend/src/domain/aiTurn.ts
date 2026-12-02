import type { ApiTurnStatus } from "@/api/schemas/common";

/**
 * How a stored AI turn ended (the reworked backend's `status`), in the app's terms. The question
 * and its reply carry the same outcome.
 * - `answered`: the model answered.
 * - `stoppedEarly`: it answered, but ran out of lookups first, so the answer may be incomplete.
 * - `timeout`, `error`: the model did not answer. The reply is a sentence the server wrote instead,
 *   the turn uses none of the conversation's messages, and the model is never shown it again.
 */
export type TurnOutcome = "answered" | "stoppedEarly" | "timeout" | "error";

/** Why a turn got no answer. */
export type UnansweredReason = Extract<TurnOutcome, "timeout" | "error">;

/**
 * The outcome of a stored turn. Nothing is stored for "not_ready", so a stored message that says so
 * is read as a failed turn rather than an answer.
 */
export function turnOutcome(status: ApiTurnStatus): TurnOutcome {
  switch (status) {
    case "ok":
      return "answered";
    case "step_limit":
      return "stoppedEarly";
    case "timeout":
      return "timeout";
    case "error":
    case "not_ready":
      return "error";
  }
}

/**
 * The start of the reply the server writes when the agent ran out of lookups before it had any
 * answer at all (backend `chat.py`, `STEP_LIMIT_REPLY`), stored with `status: "step_limit"`.
 */
const STEP_LIMIT_REPLY_START = "This question needed more lookups than one answer may use";

/** Whether a stopped-early reply is the server's own sentence saying so, which needs no note under it. */
export function saysItStoppedEarly(reply: string): boolean {
  return reply.trimStart().startsWith(STEP_LIMIT_REPLY_START);
}

/** Whether the turn got no answer: its reply is the server's apology, never an answer to print as one. */
export function isUnanswered(outcome: TurnOutcome): outcome is UnansweredReason {
  return outcome === "timeout" || outcome === "error";
}

/** A stored message, as far as finding a turn's reply needs it. */
interface StoredMessage {
  role: "user" | "assistant" | "unknown";
  content: string;
}

/**
 * The stored reply to the message just sent: the newest assistant message, but only when it comes
 * after the newest question and that question is the text sent. Otherwise null, and the turn's
 * reply is unread: the turn is not in the conversation (a warm-up answer stores nothing), and an
 * earlier turn's reply must never stand for it.
 */
export function storedReplyTo<M extends StoredMessage>(messages: readonly M[], sent: string): M | null {
  const roles = messages.map((message) => message.role);
  const asked = roles.lastIndexOf("user");
  const answered = roles.lastIndexOf("assistant");
  const question = messages[asked];
  const reply = messages[answered];
  if (question === undefined || reply === undefined || answered < asked) return null;
  return question.content.trim() === sent.trim() ? reply : null;
}
