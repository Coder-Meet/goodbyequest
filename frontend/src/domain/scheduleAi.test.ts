import { describe, expect, it } from "vitest";
import { aiAssistResponseSchema, scheduleAiMessagesSchema, scheduleAiThreadsSchema } from "@/api/schemas/schedules";
import assist from "@/demo/fixtures/authed/schedule-ai-assist-response.json";
import messages from "@/demo/fixtures/authed/schedule-ai-thread-9310-messages.json";
import threads from "@/demo/fixtures/authed/schedule-ai-threads.json";
import { normalizeScheduleAiConversation, normalizeScheduleAiReply, normalizeScheduleAiThread, replyInConversation } from "./scheduleAi";

const withStatus = (status: string | undefined) => normalizeScheduleAiReply(aiAssistResponseSchema.parse({ ...assist, status }));

describe("Schedule AI view models", () => {
  it("reads a reply with its proposals and limits", () => {
    const reply = normalizeScheduleAiReply(aiAssistResponseSchema.parse(assist));
    expect(reply).toMatchObject({ kind: "answer", threadId: 9310, messagesRemaining: 19, isLocked: false, text: assist.response, stoppedEarly: false });
    expect(reply.kind === "answer" ? reply.proposals.map((proposal) => proposal.action) : []).toEqual(["swap"]);
  });

  it("reads a turn that timed out, failed or found the assistant loading as unanswered, never as an answer", () => {
    expect(withStatus("timeout")).toEqual({ kind: "unanswered", threadId: 9310, reason: "timeout" });
    expect(withStatus("error")).toEqual({ kind: "unanswered", threadId: 9310, reason: "error" });
    expect(withStatus("not_ready")).toEqual({ kind: "unanswered", threadId: 9310, reason: "notReady" });
    expect(withStatus("step_limit")).toMatchObject({ kind: "answer", stoppedEarly: true });
    expect(withStatus(undefined)).toMatchObject({ kind: "answer", stoppedEarly: false });
  });

  it("reads thread summaries and a past conversation with valid dates (AI-20)", () => {
    const summaries = scheduleAiThreadsSchema.parse(threads).map(normalizeScheduleAiThread);
    expect(summaries.every((summary) => summary.createdAt instanceof Date)).toBe(true);
    const conversation = normalizeScheduleAiConversation(scheduleAiMessagesSchema.parse(messages));
    expect(conversation).toMatchObject({ threadId: 9310, messagesRemaining: messages.messages_remaining });
    expect(conversation.messages.every((message) => message.createdAt instanceof Date)).toBe(true);
    expect(conversation.messages.every((message) => message.outcome === "answered")).toBe(true);
  });
});

describe("replyInConversation (a send whose answer could not be read)", () => {
  const stored = normalizeScheduleAiConversation(scheduleAiMessagesSchema.parse(messages));
  const [question] = messages.messages;
  if (question === undefined) throw new Error("The conversation fixture is empty");

  it("reads the stored reply to the message just sent", () => {
    expect(replyInConversation(stored, question.content)).toMatchObject({ kind: "answer", threadId: 9310, proposals: [] });
  });

  it("leaves the reply unread rather than show the previous turn’s reply as the answer to a message the conversation does not hold", () => {
    expect(replyInConversation(stored, "Move my tutorial to Friday")).toBeNull();
  });
});
