import { describe, expect, it } from "vitest";
import type { ChatThread, ChatThreadSummary } from "@/domain/chat";
import { chatHeading } from "./heading";
import { parseThreadParam } from "./routeThread";

describe("parseThreadParam (map 1.3, CH-04)", () => {
  it("reads a thread id, and nothing from a path without one", () => {
    expect(parseThreadParam("9288")).toBe(9288);
    expect(parseThreadParam(undefined)).toBeNull();
  });

  it.each(["abc", "0", "-3", "1.5", "12abc", "0012", "1234567890123456"])("treats %s as no thread", (param) => {
    expect(parseThreadParam(param)).toBe("invalid");
  });
});

describe("chatHeading", () => {
  const created = new Date(2026, 10, 16, 15, 21);
  const summary: ChatThreadSummary = { id: 9288, title: "I need to take CS 341 next term. Which l...", createdAt: created, messageCount: 4, isLocked: false };
  const thread: ChatThread = { id: 9288, title: null, messages: [], isLocked: false, messagesRemaining: 13 };

  it("names the new chat, and the page while it decides", () => {
    expect(chatHeading({ kind: "new" }, undefined, undefined)).toEqual({ title: "New chat", documentTitle: null, startedOn: null });
    expect(chatHeading({ kind: "resolving" }, undefined, [summary]).title).toBe("AI Chat");
  });

  it("names a loading thread from the chat list, with the day it started", () => {
    expect(chatHeading({ kind: "thread", threadId: 9288 }, undefined, [summary])).toEqual({
      title: "I need to take CS 341 next term. Which l…",
      documentTitle: "I need to take CS 341 next term. Which l…",
      startedOn: created,
    });
  });

  it("keeps the route’s name while nothing is known about the thread", () => {
    expect(chatHeading({ kind: "thread", threadId: 1 }, undefined, [summary])).toEqual({ title: "AI Chat", documentTitle: null, startedOn: null });
  });

  it("dates an untitled thread from its first message when the list does not have it", () => {
    const first = { id: 1, role: "user" as const, content: "Hi", toolCalls: [], createdAt: created, outcome: "answered" as const };
    expect(chatHeading({ kind: "thread", threadId: 9288 }, { ...thread, messages: [first] }, []).title).toBe("Chat from 16 Nov");
  });
});
