import type {
  ApiChatResponse,
  ApiFileUploadResponse,
  ApiThreadDetail,
  ApiThreadMessage,
  ApiThreadSummary,
  ApiToolCall,
} from "@/api/schemas/chat";
import { isUnanswered, storedReplyTo, turnOutcome, type TurnOutcome, type UnansweredReason } from "./aiTurn";
import { type CourseSummary, normalizeCourseSummary } from "./course";
import { parseServerDateTime } from "./dates";
import { normalizeProposal, type ScheduleProposal } from "./proposal";
import { blankToNull } from "./text";

/** A tool the AI used to answer, in the order it used them. The same tool can appear twice. */
export interface ToolCall {
  /** The model's own name for it, for example "sql_course_lookup". Unknown names must still render. */
  name: string;
  snippet: string | null;
}

export type MessageRole = "user" | "assistant" | "unknown";

export interface ChatMessage {
  id: number;
  role: MessageRole;
  /** Markdown for assistant messages. */
  content: string;
  toolCalls: ToolCall[];
  createdAt: Date | null;
  /** How its turn ended. A reply whose turn got no answer is the server's apology, not an answer. */
  outcome: TurnOutcome;
}

export interface ChatThreadSummary {
  id: number;
  /** Null for a thread nobody titled. */
  title: string | null;
  createdAt: Date | null;
  /** User and assistant messages together. */
  messageCount: number;
  isLocked: boolean;
}

/**
 * One conversation as the server stores it. Course chips, proposals and attachments are not
 * part of it: the server returns those only in the reply to a message.
 */
export interface ChatThread {
  id: number;
  title: string | null;
  /** Oldest first. */
  messages: ChatMessage[];
  isLocked: boolean;
  /** User messages left before the thread locks. */
  messagesRemaining: number;
}

/**
 * The server's reply to one message; every turn answers 200, a failed one too. While the AI is
 * still starting the server sends a notice instead, saves nothing and counts nothing; that notice
 * is not part of any thread. A turn that timed out or failed is stored (the question and the
 * server's apology, both marked) and counts against nothing.
 */
export type ChatReply =
  | { kind: "warmingUp"; notice: string }
  /**
   * The server took the message, but neither its answer nor the thread could be read (a backend
   * change both share): sent, and its reply is not readable here. Never a failure to send again.
   */
  | { kind: "unread"; threadId: number }
  | {
      kind: "unanswered";
      threadId: number;
      /** The stored apology, which stands for the turn. */
      messageId: number;
      reason: UnansweredReason;
    }
  | {
      kind: "answer";
      threadId: number;
      /** The saved assistant message. */
      messageId: number;
      text: string;
      toolCalls: ToolCall[];
      /** Courses the answer mentions, looked up by the server. */
      referencedCourses: CourseSummary[];
      proposals: ScheduleProposal[];
      /** The agent ran out of lookups before it finished: the answer may be incomplete. */
      stoppedEarly: boolean;
      isLocked: boolean;
      messagesRemaining: number;
    };

/** A file the server has read. `context` goes back with the next message as an attachment. */
export interface UploadedFile {
  fileId: string;
  filename: string;
  kind: "pdf" | "image" | "unknown";
  /** PDF: extracted text. Image: the whole file as a data URL. */
  context: string;
}

const WARMING_UP_MODEL = "warming-up";

function normalizeToolCall(raw: ApiToolCall): ToolCall {
  return { name: raw.tool_name, snippet: blankToNull(raw.snippet) };
}

function normalizeMessage(raw: ApiThreadMessage): ChatMessage {
  return {
    id: raw.id,
    role: raw.role,
    content: raw.content,
    toolCalls: raw.tool_calls.map(normalizeToolCall),
    createdAt: parseServerDateTime(raw.created_at),
    outcome: turnOutcome(raw.status),
  };
}

export function normalizeThreadSummary(raw: ApiThreadSummary): ChatThreadSummary {
  return {
    id: raw.id,
    title: blankToNull(raw.title),
    createdAt: parseServerDateTime(raw.created_at),
    messageCount: raw.message_count,
    isLocked: raw.is_locked,
  };
}

export function normalizeThread(raw: ApiThreadDetail): ChatThread {
  return {
    id: raw.id,
    title: blankToNull(raw.title),
    messages: raw.messages.map(normalizeMessage),
    isLocked: raw.is_locked,
    messagesRemaining: raw.messages_remaining,
  };
}

export function normalizeChatReply(raw: ApiChatResponse): ChatReply {
  // The warm-up reply says "not_ready"; before the backend sent a status it carried message id 0 and
  // model "warming-up", and either one is still enough to tell.
  if (raw.status === "not_ready" || raw.message_id === 0 || raw.model === WARMING_UP_MODEL) return { kind: "warmingUp", notice: raw.ai_response };
  const outcome = turnOutcome(raw.status);
  if (isUnanswered(outcome)) return { kind: "unanswered", threadId: raw.thread_id, messageId: raw.message_id, reason: outcome };
  return {
    kind: "answer",
    threadId: raw.thread_id,
    messageId: raw.message_id,
    text: raw.ai_response,
    toolCalls: raw.tool_calls.map(normalizeToolCall),
    referencedCourses: raw.referenced_courses.map(normalizeCourseSummary),
    proposals: raw.schedule_proposals.map(normalizeProposal),
    stoppedEarly: outcome === "stoppedEarly",
    isLocked: raw.is_locked,
    messagesRemaining: raw.messages_remaining,
  };
}

/**
 * The reply to `sent` as the thread stores it, for a send the server answered with a body this
 * client could not read; null when the thread's newest turn is not that message (`storedReplyTo`).
 * Chips and proposals exist only in the answer, so there are none.
 */
export function replyInThread(thread: ChatThread, sent: string): ChatReply | null {
  const reply = storedReplyTo(thread.messages, sent);
  if (reply === null) return null;
  if (isUnanswered(reply.outcome)) return { kind: "unanswered", threadId: thread.id, messageId: reply.id, reason: reply.outcome };
  return {
    kind: "answer",
    threadId: thread.id,
    messageId: reply.id,
    text: reply.content,
    toolCalls: reply.toolCalls,
    referencedCourses: [],
    proposals: [],
    stoppedEarly: reply.outcome === "stoppedEarly",
    isLocked: thread.isLocked,
    messagesRemaining: thread.messagesRemaining,
  };
}

export function normalizeUploadedFile(raw: ApiFileUploadResponse): UploadedFile {
  return { fileId: raw.file_id, filename: raw.filename, kind: raw.file_type, context: raw.context };
}
