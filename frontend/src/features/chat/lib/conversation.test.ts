import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@/domain/chat";
import type { TurnOutcome } from "@/domain/aiTurn";
import { conversationItems, hasAnswer, newestMessageId, type PendingQuestion, replyAfter } from "./conversation";

const message = (id: number, role: ChatMessage["role"], createdAt: Date | null, content = `message ${id}`): ChatMessage => ({
  id,
  role,
  content,
  toolCalls: [],
  createdAt,
  outcome: "answered",
});

const mon = new Date(2026, 10, 16, 10, 21);
const thu = new Date(2026, 10, 19, 9, 5);
const thread = [message(10, "user", mon), message(11, "assistant", mon), message(12, "user", thu), message(13, "assistant", thu)];

const question = (afterMessageId: number | null): PendingQuestion => ({
  text: "And which has fewer assignments?",
  attachmentNames: ["degree-audit.pdf"],
  startedAt: thu.getTime(),
  afterMessageId,
});

describe("conversationItems", () => {
  it("prints a day line before each new day, and pairs each question with its answer", () => {
    const items = conversationItems(thread, null);
    expect(items.map((item) => (item.kind === "day" ? item.label : `${item.kind}`))).toEqual([
      "Mon 16 Nov",
      "student",
      "advisor",
      "Thu 19 Nov",
      "student",
      "advisor",
    ]);
    expect(items.filter((item) => item.kind === "student").map((item) => item.replyId)).toEqual([11, 13]);
  });

  it("leaves a question without an answer unpaired, and prints no day line for a message with no date", () => {
    const items = conversationItems([message(20, "user", null)], null);
    expect(items).toEqual([{ kind: "student", key: "message-20", message: message(20, "user", null), replyId: null }]);
  });

  it("gives every item its own key, from the server’s ids (CH-47)", () => {
    const keys = conversationItems(thread, question(13)).map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("puts the question on its way after the thread, with its text (CH-10)", () => {
    const items = conversationItems(thread, question(13));
    expect(items.at(-1)).toMatchObject({ kind: "pending", showText: true, question: { text: "And which has fewer assignments?" } });
  });

  it("stops printing the question once the server has saved it, keeping the wait", () => {
    const saved = [...thread, message(14, "user", thu, "And which has fewer assignments?")];
    const items = conversationItems(saved, question(13));
    expect(items.filter((item) => item.kind === "student")).toHaveLength(3);
    expect(items.at(-1)).toMatchObject({ kind: "pending", showText: false });
  });

  it("drops the wait once the answer is in the thread (CH-14, CH-18)", () => {
    const answered = [...thread, message(14, "user", thu), message(15, "assistant", thu)];
    expect(conversationItems(answered, question(13)).some((item) => item.kind === "pending")).toBe(false);
    expect(hasAnswer(answered, 13)).toBe(true);
    expect(hasAnswer(thread, 13)).toBe(false);
  });

  it("counts any answer as new for a question asked in an empty thread", () => {
    expect(hasAnswer([], null)).toBe(false);
    expect(hasAnswer([message(1, "user", mon), message(2, "assistant", mon)], null)).toBe(true);
  });
});

describe("conversationItems with turns the model did not answer (the turn status)", () => {
  const failed = (id: number, role: ChatMessage["role"], outcome: TurnOutcome = "error", content = `message ${id}`): ChatMessage => ({ ...message(id, role, thu, content), outcome });
  const withFailure = [...thread, failed(14, "user", "error", "Which lab fits?"), failed(15, "assistant")];
  const kinds = (items: ReturnType<typeof conversationItems>) => items.filter((item) => item.kind !== "day").map((item) => item.kind);

  it("prints the question and a failure in place of the reply, never the apology as an answer; the last one can be asked again", () => {
    const items = conversationItems(withFailure, null);
    expect(kinds(items)).toEqual(["student", "advisor", "student", "advisor", "student", "unanswered"]);
    expect(items.at(-1)).toEqual({ kind: "unanswered", key: "message-15", reason: "error", question: "Which lab fits?" });
    expect(items.filter((item) => item.kind === "student").at(-1)).toMatchObject({ replyId: null });
  });

  it("offers Ask again only on the conversation’s last turn, and not while a question is on its way", () => {
    const later = [...withFailure, message(16, "user", thu), message(17, "assistant", thu)];
    expect(conversationItems(later, null).find((item) => item.kind === "unanswered")).toMatchObject({ question: null, reason: "error" });
    expect(conversationItems(withFailure, question(15)).find((item) => item.kind === "unanswered")).toMatchObject({ question: null });
  });

  it("leaves out the turn the outcome row stands for, question and reply, since the question is back in the box", () => {
    expect(kinds(conversationItems(withFailure, null, 15))).toEqual(["student", "advisor", "student", "advisor"]);
  });

  it("keeps the wait, with the question, while the failed reply to the pending question is about to become the outcome row", () => {
    const items = conversationItems(withFailure, question(13));
    expect(kinds(items)).toEqual(["student", "advisor", "student", "advisor", "pending"]);
    expect(items.at(-1)).toMatchObject({ kind: "pending", showText: true });
  });

  it("finds a reply of either kind after the question, and calls only a real answer an answer", () => {
    expect(replyAfter(withFailure, 13)?.id).toBe(15);
    expect(hasAnswer(withFailure, 13)).toBe(false);
    const stoppedEarly = [...thread, failed(14, "user", "stoppedEarly"), failed(15, "assistant", "stoppedEarly")];
    expect(hasAnswer(stoppedEarly, 13)).toBe(true);
    expect(conversationItems(stoppedEarly, null).at(-1)).toMatchObject({ kind: "advisor" });
  });
});

describe("newestMessageId", () => {
  it("is the highest id, or null for an empty thread", () => {
    expect(newestMessageId([message(5, "user", mon), message(9, "assistant", mon), message(7, "user", mon)])).toBe(9);
    expect(newestMessageId([])).toBeNull();
  });
});
