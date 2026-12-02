import { isUnanswered, type UnansweredReason } from "@/domain/aiTurn";
import type { ChatMessage } from "@/domain/chat";
import { formatDayDate } from "./titles";

/** A question on its way: shown under the thread until the server has its answer (CH-10, CH-17, CH-18). */
export interface PendingQuestion {
  /** Trimmed, as sent. */
  text: string;
  attachmentNames: readonly string[];
  /** Milliseconds since the epoch. */
  startedAt: number;
  /** The newest message the thread held when the question went; null for a thread that was empty. */
  afterMessageId: number | null;
}

export type ConversationItem =
  /** "Mon 16 Nov", before the first message of each day. */
  | { kind: "day"; key: string; label: string }
  /** A student's message; `replyId` is the answer after it, which keeps the files it was sent with. */
  | { kind: "student"; key: string; message: ChatMessage; replyId: number | null }
  | { kind: "advisor"; key: string; message: ChatMessage }
  /**
   * A stored turn the model did not answer: printed in the reply's place as a failure, never as an
   * answer. `question` is set on the newest one, which can be asked again.
   */
  | { kind: "unanswered"; key: string; reason: UnansweredReason; question: string | null }
  /**
   * The pending question and the wait. `showText` is false once the server has saved the question
   * itself, so it is never printed twice.
   */
  | { kind: "pending"; key: string; question: PendingQuestion; showText: boolean };

const after = (id: number, afterMessageId: number | null) => afterMessageId === null || id > afterMessageId;

/** The reply the thread holds to a question asked at that point, answered or not. */
export function replyAfter(messages: readonly ChatMessage[], afterMessageId: number | null): ChatMessage | undefined {
  return messages.find((message) => message.role === "assistant" && after(message.id, afterMessageId));
}

/** Whether the thread holds an answer newer than the point the question was asked at; a failed turn's apology is not one. */
export function hasAnswer(messages: readonly ChatMessage[], afterMessageId: number | null): boolean {
  const reply = replyAfter(messages, afterMessageId);
  return reply !== undefined && !isUnanswered(reply.outcome);
}

/** A failed turn's reply, and the question just before it, which go together. */
function failedTurnIds(messages: readonly ChatMessage[], shouldHide: (reply: ChatMessage) => boolean): Set<number> {
  const ids = new Set<number>();
  messages.forEach((message, index) => {
    if (message.role !== "assistant" || !isUnanswered(message.outcome) || !shouldHide(message)) return;
    ids.add(message.id);
    const question = messages[index - 1];
    if (question?.role === "user") ids.add(question.id);
  });
  return ids;
}

function hasQuestion(messages: readonly ChatMessage[], afterMessageId: number | null): boolean {
  return messages.some((message) => message.role === "user" && after(message.id, afterMessageId));
}

const dayOf = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/**
 * The conversation as it is printed (spec e, Message; f, AI Chat): the server's messages in order
 * with a day line before each new day, then the question still waiting for its answer, if any.
 * Every key comes from a server id, so no two items share one (CH-47).
 *
 * A turn the model did not answer prints its question and a failure row in place of the reply. Two
 * such turns are left out, because the outcome row under the conversation stands for them and their
 * question is back in the box (chat.html#error): the one `standingFor` names (its reply's id), and
 * one that answers the pending question, which is about to become that row.
 */
export function conversationItems(messages: readonly ChatMessage[], pending: PendingQuestion | null, standingFor: number | null = null): ConversationItem[] {
  const hidden = failedTurnIds(messages, (reply) => reply.id === standingFor || (pending !== null && after(reply.id, pending.afterMessageId)));
  const shown = messages.filter((message) => !hidden.has(message.id));
  // Only the conversation's last reply, when it is a failure and nothing is on its way, offers "Ask again".
  const askable = pending === null ? [...shown].reverse().find((message) => message.role === "assistant")?.id : undefined;
  const items: ConversationItem[] = [];
  let lastDay: string | null = null;
  const addDay = (date: Date | null, key: string) => {
    if (date === null || dayOf(date) === lastDay) return;
    lastDay = dayOf(date);
    items.push({ kind: "day", key: `day-${key}`, label: formatDayDate(date) });
  };

  shown.forEach((message, index) => {
    addDay(message.createdAt, String(message.id));
    const key = `message-${message.id}`;
    if (message.role === "user") {
      const next = shown[index + 1];
      const answered = next !== undefined && next.role === "assistant" && !isUnanswered(next.outcome);
      items.push({ kind: "student", key, message, replyId: answered ? next.id : null });
    } else if (isUnanswered(message.outcome)) {
      const question = shown[index - 1];
      const askAgain = message.id === askable && question?.role === "user" ? question.content : null;
      items.push({ kind: "unanswered", key, reason: message.outcome, question: askAgain });
    } else {
      items.push({ kind: "advisor", key, message });
    }
  });

  if (pending !== null && !hasAnswer(shown, pending.afterMessageId)) {
    const showText = !hasQuestion(shown, pending.afterMessageId);
    if (showText) addDay(new Date(pending.startedAt), "pending");
    items.push({ kind: "pending", key: "pending", question: pending, showText });
  }
  return items;
}

/** The id of the thread's newest message, which a reply to the next question will come after. */
export function newestMessageId(messages: readonly ChatMessage[]): number | null {
  return messages.reduce<number | null>((newest, message) => (newest === null || message.id > newest ? message.id : newest), null);
}
