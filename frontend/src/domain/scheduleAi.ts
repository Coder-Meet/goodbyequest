import type {
  ApiAiAssistResponse,
  ApiScheduleAiMessages,
  ApiScheduleAiThreadSummary,
} from "@/api/schemas/schedules";
import { isUnanswered, storedReplyTo, turnOutcome, type TurnOutcome, type UnansweredReason } from "./aiTurn";
import type { MessageRole } from "./chat";
import { parseServerDateTime } from "./dates";
import { normalizeProposal, type ScheduleProposal } from "./proposal";
import { blankToNull } from "./text";

export interface ScheduleAiThreadSummary {
  id: number;
  /** "Schedule AI — <schedule name>" for every thread today. */
  title: string | null;
  createdAt: Date | null;
  messageCount: number;
  isLocked: boolean;
}

export interface ScheduleAiMessage {
  id: number;
  role: MessageRole;
  content: string;
  createdAt: Date | null;
  /** How its turn ended. A reply whose turn got no answer is the server's apology, not an answer. */
  outcome: TurnOutcome;
}

/** A past Schedule AI conversation. Its proposals are not stored, so history has text only. */
export interface ScheduleAiConversation {
  threadId: number;
  title: string | null;
  isLocked: boolean;
  messagesRemaining: number;
  messages: ScheduleAiMessage[];
}

/**
 * The server's reply to one Schedule AI message; every turn answers 200, a failed one too. Nothing
 * on the schedule changes until proposals are applied. A turn that timed out or failed is stored
 * (the question and the server's apology, both marked) and counts against nothing.
 */
export type ScheduleAiReply =
  | {
      kind: "answer";
      /** The thread the server used or created. Later messages continue it. */
      threadId: number | null;
      text: string;
      proposals: ScheduleProposal[];
      /** The agent ran out of lookups before it finished: the answer may be incomplete. */
      stoppedEarly: boolean;
      isLocked: boolean;
      messagesRemaining: number;
    }
  | {
      kind: "unanswered";
      /** The thread the turn was stored in, which a retry continues. */
      threadId: number | null;
      /** `notReady`: the assistant is still loading and stored nothing. */
      reason: UnansweredReason | "notReady";
    }
  /**
   * The server took the message, but neither its answer nor the conversation could be read (a
   * backend change both share): sent, and its reply is not readable here. Never a failure to send
   * again. `threadId` is null when the thread list could not be read either.
   */
  | { kind: "unread"; threadId: number | null };

export function normalizeScheduleAiThread(raw: ApiScheduleAiThreadSummary): ScheduleAiThreadSummary {
  return {
    id: raw.id,
    title: blankToNull(raw.title),
    createdAt: parseServerDateTime(raw.created_at),
    messageCount: raw.message_count,
    isLocked: raw.is_locked,
  };
}

export function normalizeScheduleAiConversation(raw: ApiScheduleAiMessages): ScheduleAiConversation {
  return {
    threadId: raw.thread_id,
    title: blankToNull(raw.title),
    isLocked: raw.is_locked,
    messagesRemaining: raw.messages_remaining,
    messages: raw.messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: parseServerDateTime(message.created_at),
      outcome: turnOutcome(message.status),
    })),
  };
}

export function normalizeScheduleAiReply(raw: ApiAiAssistResponse): ScheduleAiReply {
  if (raw.status === "not_ready") return { kind: "unanswered", threadId: raw.thread_id, reason: "notReady" };
  const outcome = turnOutcome(raw.status);
  if (isUnanswered(outcome)) return { kind: "unanswered", threadId: raw.thread_id, reason: outcome };
  return {
    kind: "answer",
    threadId: raw.thread_id,
    text: raw.response,
    proposals: raw.proposed_changes.map(normalizeProposal),
    stoppedEarly: outcome === "stoppedEarly",
    isLocked: raw.is_locked,
    messagesRemaining: raw.messages_remaining,
  };
}

/**
 * The reply to `sent` as the conversation stores it, for a send the server answered with a body
 * this client could not read; null when the conversation's newest turn is not that message
 * (`storedReplyTo`). Its proposals exist only in the answer, so there are none.
 */
export function replyInConversation(conversation: ScheduleAiConversation, sent: string): ScheduleAiReply | null {
  const reply = storedReplyTo(conversation.messages, sent);
  if (reply === null) return null;
  if (isUnanswered(reply.outcome)) return { kind: "unanswered", threadId: conversation.threadId, reason: reply.outcome };
  return {
    kind: "answer",
    threadId: conversation.threadId,
    text: reply.content,
    proposals: [],
    stoppedEarly: reply.outcome === "stoppedEarly",
    isLocked: conversation.isLocked,
    messagesRemaining: conversation.messagesRemaining,
  };
}
