import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setStoreUser } from "@/stores/createUserStore";
import { claimOutgoing, currentNewChat, nextNewChat, resetChatSession, setOutcome, setOutgoing, useOutcome, useOutgoing } from "./chatSession";
import { chatUiStore, MAX_DRAFTS, moveDraft, readDraft, setLastOpen, writeDraft } from "./chatUiStore";
import { STILL_HERE_MS, unlessLeaving, watchForLeave } from "./pageLeaving";
import { pendingSendStore, pendingThreadCreated, setPendingSend } from "./pendingSendStore";

afterEach(resetChatSession);

describe("chatUiStore (CH-44, CH-45, G-15, G-16)", () => {
  it("keeps a draft per conversation and per account, and gives each account only its own", () => {
    setStoreUser("user_a");
    writeDraft("new", "a new question");
    writeDraft(9288, "about CS 341");
    expect(readDraft("new")).toBe("a new question");
    expect(readDraft(9288)).toBe("about CS 341");
    expect(readDraft(9301)).toBe("");

    setStoreUser("user_b");
    expect(readDraft("new")).toBe("");
    expect(readDraft(9288)).toBe("");

    setStoreUser("user_a");
    expect(readDraft(9288)).toBe("about CS 341");
  });

  it("survives a reload: a draft is stored under the account’s key", () => {
    setStoreUser("user_a");
    writeDraft(42, "kept");
    setLastOpen(42);
    expect(JSON.parse(window.localStorage.getItem("gq:user_a:chat-ui") ?? "null")).toEqual({
      version: 1,
      state: { lastOpen: 42, drafts: { "thread:42": "kept" } },
    });
  });

  it("forgets an emptied draft, and keeps only the newest drafts", () => {
    setStoreUser("user_a");
    writeDraft(1, "first");
    writeDraft(1, "");
    expect(chatUiStore.getState().drafts).toEqual({});
    for (let thread = 1; thread <= MAX_DRAFTS + 3; thread += 1) writeDraft(thread, `draft ${thread}`);
    expect(Object.keys(chatUiStore.getState().drafts)).toHaveLength(MAX_DRAFTS);
    expect(readDraft(3)).toBe("");
    expect(readDraft(4)).toBe("draft 4");
    expect(readDraft(MAX_DRAFTS + 3)).toBe(`draft ${MAX_DRAFTS + 3}`);
  });

  it("moves a draft ahead of what the other conversation holds", () => {
    setStoreUser("user_a");
    writeDraft(7, "the full thread’s question");
    writeDraft("new", "half typed");
    moveDraft(7, "new");
    expect(readDraft(7)).toBe("");
    expect(readDraft("new")).toBe("the full thread’s question\n\nhalf typed");
  });

  it("drops stored data it cannot read, and keeps what it can", () => {
    window.localStorage.setItem("gq:user_c:chat-ui", JSON.stringify({ version: 1, state: { lastOpen: "somewhere", drafts: { new: "ok", "thread:3": 12 } } }));
    setStoreUser("user_c");
    expect(chatUiStore.getState()).toEqual({ lastOpen: null, drafts: { new: "ok" } });
  });
});

describe("pendingSendStore (CH-18)", () => {
  it("records the question on its way, and the thread a new chat got", () => {
    setStoreUser("user_a");
    setPendingSend({ threadId: null, newChat: 2, text: "Hello", attachmentNames: [], startedAt: 1000, afterMessageId: null });
    pendingThreadCreated(77);
    expect(pendingSendStore.getState().pending).toEqual({ threadId: 77, newChat: null, text: "Hello", attachmentNames: [], startedAt: 1000, afterMessageId: null });
    setStoreUser("user_b");
    expect(pendingSendStore.getState().pending).toBeNull();
  });
});

describe("chatSession", () => {
  it("numbers each new chat", () => {
    const first = currentNewChat();
    expect(nextNewChat()).toBe(first + 1);
    expect(currentNewChat()).toBe(first + 1);
  });

  it("starts afresh for another account (G-15)", () => {
    setOutgoing("user_a", { phase: "sending" });
    setOutcome("user_a", "new", { kind: "warmingUp" });
    expect(renderHook(() => useOutcome("user_a", "new")).result.current).toEqual({ kind: "warmingUp" });
    expect(renderHook(() => useOutcome("user_b", "new")).result.current).toBeNull();
    setOutcome("user_b", 5, { kind: "unanswered" });
    expect(renderHook(() => useOutgoing("user_b")).result.current).toBeNull();
    expect(renderHook(() => useOutcome("user_a", "new")).result.current).toBeNull();
  });

  it("lets one message out at a time in the tab, and another account start afresh (CH-05)", () => {
    expect(claimOutgoing("user_a", { phase: "sending" })).toBe(true);
    expect(claimOutgoing("user_a", { phase: "sending" })).toBe(false);
    expect(claimOutgoing("user_b", { phase: "sending" })).toBe(true);
    setOutgoing("user_b", null);
    expect(claimOutgoing("user_b", { phase: "sending" })).toBe(true);
  });
});

describe("pageLeaving (CH-18)", () => {
  afterEach(() => vi.useRealTimers());

  it("holds a failure back while the page is being left, and listens only while a send runs", () => {
    vi.useFakeTimers();
    const stopWatching = watchForLeave();
    window.dispatchEvent(new Event("beforeunload"));
    const settle = vi.fn();
    unlessLeaving(settle);
    expect(settle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(STILL_HERE_MS);
    expect(settle).toHaveBeenCalledOnce();

    // With no send running, nothing listens: a leave that comes to nothing changes nothing later.
    stopWatching();
    window.dispatchEvent(new Event("beforeunload"));
    const later = vi.fn();
    unlessLeaving(later);
    expect(later).toHaveBeenCalledOnce();
  });

  it("keeps listening until the last of several sends is settled", () => {
    vi.useFakeTimers();
    const stopFirst = watchForLeave();
    const stopSecond = watchForLeave();
    stopFirst();
    stopFirst();
    window.dispatchEvent(new Event("beforeunload"));
    const settle = vi.fn();
    unlessLeaving(settle);
    expect(settle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(STILL_HERE_MS);
    expect(settle).toHaveBeenCalledOnce();
    stopSecond();
  });
});
