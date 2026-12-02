import { describe, expect, it } from "vitest";
import { chatResponseSchema, fileUploadResponseSchema, threadDetailSchema, threadSummariesSchema } from "@/api/schemas/chat";
import plain from "@/demo/fixtures/authed/chat-message-response.json";
import warmingUp from "@/demo/fixtures/authed/chat-message-response-warming-up.json";
import thread from "@/demo/fixtures/authed/chat-thread-9301-cs479-prereqs.json";
import threads from "@/demo/fixtures/authed/chat-threads.json";
import upload from "@/demo/fixtures/authed/chat-upload-response-pdf.json";
import { buildChatResponse, buildThreadDetail } from "@/test/factories";
import { normalizeChatReply, normalizeThread, normalizeThreadSummary, normalizeUploadedFile, replyInThread } from "./chat";

const reply = (overrides: Parameters<typeof buildChatResponse>[0]) => normalizeChatReply(chatResponseSchema.parse(buildChatResponse(overrides)));

/** The same answer from the live backend, which sent no status. */
function withoutStatus(overrides: Parameters<typeof buildChatResponse>[0] = {}): Record<string, unknown> {
  const body: Record<string, unknown> = { ...buildChatResponse(overrides) };
  delete body.status;
  return body;
}

describe("normalizeChatReply", () => {
  it("reads an answer with its tools and courses", () => {
    const reply = normalizeChatReply(chatResponseSchema.parse(plain));
    expect(reply).toMatchObject({ kind: "answer", threadId: plain.thread_id, messageId: plain.message_id, text: plain.ai_response });
    if (reply.kind !== "answer") throw new Error("Expected an answer");
    expect(reply.referencedCourses).toHaveLength(plain.referenced_courses.length);
    expect(reply.toolCalls.map((tool) => tool.name)).toEqual(plain.tool_calls.map((tool) => tool.tool_name));
  });

  it("recognises the warm-up notice, which is not a saved message (CH-25)", () => {
    expect(normalizeChatReply(chatResponseSchema.parse(warmingUp))).toEqual({ kind: "warmingUp", notice: warmingUp.ai_response });
    // By its status alone, and, from a backend that sent none, by its message id or model alone.
    expect(reply({ status: "not_ready" })).toMatchObject({ kind: "warmingUp" });
    expect(normalizeChatReply(chatResponseSchema.parse(withoutStatus({ message_id: 0 })))).toMatchObject({ kind: "warmingUp" });
  });

  it("reads a turn that timed out or failed as unanswered, never as an answer: the server’s sentence is not kept", () => {
    expect(reply({ status: "error", message_id: 470, ai_response: "I’m sorry, I encountered an error." })).toEqual({ kind: "unanswered", threadId: 9301, messageId: 470, reason: "error" });
    expect(reply({ status: "timeout" })).toEqual({ kind: "unanswered", threadId: 9301, messageId: 48404, reason: "timeout" });
  });

  it("reads a turn that stopped at the step limit as an answer that stopped early, and an answer without a status as an answer", () => {
    expect(reply({ status: "step_limit" })).toMatchObject({ kind: "answer", stoppedEarly: true });
    expect(reply({ status: "ok" })).toMatchObject({ kind: "answer", stoppedEarly: false });
    expect(normalizeChatReply(chatResponseSchema.parse(withoutStatus()))).toMatchObject({ kind: "answer", stoppedEarly: false });
  });

  it("reads a status this client does not know as a failed turn", () => {
    expect(reply({ status: "overloaded" as "error" })).toMatchObject({ kind: "unanswered", reason: "error" });
  });
});

describe("threads", () => {
  it("reads summaries, keeping an untitled thread untitled", () => {
    const summaries = threadSummariesSchema.parse(threads).map(normalizeThreadSummary);
    expect(summaries).toHaveLength(threads.length);
    expect(summaries.every((summary) => summary.createdAt instanceof Date)).toBe(true);
    const [first] = threadSummariesSchema.parse(threads);
    if (first === undefined) throw new Error("The fixture has no threads");
    expect(normalizeThreadSummary({ ...first, title: "  " }).title).toBeNull();
  });

  it("reads a conversation oldest first, with tool calls and parsed dates", () => {
    const conversation = normalizeThread(threadDetailSchema.parse(thread));
    expect(conversation.messages.map((message) => message.role)).toEqual(thread.messages.map((message) => message.role));
    expect(conversation.messages.every((message) => message.createdAt instanceof Date)).toBe(true);
    expect(conversation.messagesRemaining).toBe(thread.messages_remaining);
    expect(conversation.messages.every((message) => message.outcome === "answered")).toBe(true);
  });

  it("reads each stored message’s turn outcome, a stored not_ready as failed", () => {
    const detail = buildThreadDetail({
      messages: (["ok", "step_limit", "timeout", "error"] as const).map((status, index) => ({
        id: index + 1,
        role: "assistant",
        content: status,
        tool_calls: [],
        created_at: "2026-11-27 18:19:39.211184+00:00",
        status,
      })),
    });
    expect(normalizeThread(threadDetailSchema.parse(detail)).messages.map((message) => message.outcome)).toEqual(["answered", "stoppedEarly", "timeout", "error"]);
    const notReady = threadDetailSchema.parse({ ...detail, messages: [{ ...detail.messages[0], status: "not_ready" }] });
    expect(normalizeThread(notReady).messages[0]?.outcome).toBe("error");
  });
});

describe("replyInThread (a send whose answer could not be read)", () => {
  const stored = normalizeThread(threadDetailSchema.parse(thread));

  it("reads the stored reply to the message just sent", () => {
    expect(replyInThread(stored, "ok and how full is it right now")).toMatchObject({ kind: "answer", threadId: thread.id, messageId: 48315, proposals: [] });
  });

  it("leaves the reply unread rather than show the previous turn’s reply as the answer to a message the thread does not hold", () => {
    expect(replyInThread(stored, "Is CS 479 offered in Spring?")).toBeNull();
  });
});

describe("normalizeUploadedFile", () => {
  it("keeps what the next message needs", () => {
    expect(normalizeUploadedFile(fileUploadResponseSchema.parse(upload))).toEqual({
      fileId: upload.file_id,
      filename: upload.filename,
      kind: "pdf",
      context: upload.context,
    });
  });
});
