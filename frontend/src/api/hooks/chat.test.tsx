import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import plainReply from "@/demo/fixtures/authed/chat-message-response.json";
import warmingUp from "@/demo/fixtures/authed/chat-message-response-warming-up.json";
import created from "@/demo/fixtures/authed/chat-thread-create-response.json";
import thread9301 from "@/demo/fixtures/authed/chat-thread-9301-cs479-prereqs.json";
import threads from "@/demo/fixtures/authed/chat-threads.json";
import errorResponses from "@/demo/fixtures/authed/error-responses.json";
import type { ChatReply, ChatThread } from "@/domain/chat";
import { queryKeys } from "../queryKeys";
import { abortable, createFakeBackend, deferred, type FakeBackend, json, renderDataHook } from "../testing";
import {
  type ChatSendVariables,
  useChatSend,
  useChatThread,
  useChatThreads,
  useCreateChatThread,
  useDeleteChatThread,
  usePendingChatSends,
} from "./chat";

const THREAD = plainReply.thread_id;
const SEND: ChatSendVariables = { threadId: THREAD, message: "Is CS 341 hard?", attachments: [] };

afterEach(() => {
  vi.useRealTimers();
});

describe("useChatThreads and useChatThread", () => {
  it("lists the chat threads only", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/chat/threads", () => json(threads));
    const { result } = renderDataHook(() => useChatThreads(), { backend });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(backend.calls[0]?.url.searchParams.get("thread_type")).toBe("chat");
    expect(result.current.data).toHaveLength(threads.length);
  });

  it("sends nothing for a new chat, and shows the last thread clicked when clicks race (CH-14)", async () => {
    const backend = createFakeBackend();
    const answers = new Map<string, ReturnType<typeof deferred<Response>>>();
    backend.on("GET", /^\/api\/chat\/threads\/\d+$/, (call) => {
      const answer = deferred<Response>();
      answers.set(call.path, answer);
      return abortable(call, answer.promise);
    });
    const newChat: { threadId: number | null } = { threadId: null };
    const { result, rerender } = renderDataHook(({ threadId }: { threadId: number | null }) => useChatThread(threadId), { backend }, newChat);
    expect(backend.calls).toHaveLength(0);

    rerender({ threadId: 9254 });
    await waitFor(() => expect(backend.calls).toHaveLength(1));
    rerender({ threadId: 9301 });
    await waitFor(() => expect(backend.calls).toHaveLength(2));
    expect(backend.calls[0]?.signal?.aborted).toBe(true);

    answers.get("/api/chat/threads/9301")?.resolve(json(thread9301));
    answers.get("/api/chat/threads/9254")?.resolve(json({ ...thread9301, id: 9254, title: "Wrong thread" }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.id).toBe(9301);
  });

  it("asks the server again when a thread is reopened, even seconds later (staleTime 0)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", /^\/api\/chat\/threads\/\d+$/, (call) => json({ ...thread9301, id: Number(call.path.split("/").pop()) }));
    const { result, rerender } = renderDataHook(({ threadId }: { threadId: number }) => useChatThread(threadId), { backend }, { threadId: 9301 });
    await waitFor(() => expect(result.current.data?.id).toBe(9301));

    rerender({ threadId: 9254 });
    await waitFor(() => expect(result.current.data?.id).toBe(9254));
    // Back to the first thread well inside the 30 s default: its cached copy shows, and is refetched.
    rerender({ threadId: 9301 });

    await waitFor(() => expect(backend.callsTo("GET", "/api/chat/threads/9301")).toHaveLength(2));
  });

  it("reports a deleted thread as not found, without retrying (CH-30)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/chat/threads/1", () => json(errorResponses["404-thread"].body, 404));
    const { result } = renderDataHook(() => useChatThread(1), { backend });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ kind: "not_found" });
  });
});

describe("useCreateChatThread", () => {
  it("creates the thread with the caller’s title", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/chat/threads", () => json(created));
    const { result } = renderDataHook(() => useCreateChatThread(), { backend });
    const thread = await act(() => result.current.mutateAsync({ title: "Is CS 341 hard?" }));
    expect(backend.calls[0]?.body).toEqual({ title: "Is CS 341 hard?" });
    expect(thread.id).toBe(created.id);
  });
});

describe("chat writes whose answer cannot be read (the server did the work)", () => {
  it("creates the thread all the same, finding it as the newest of its title", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/chat/threads", () => json({ id: "not a number" }));
    backend.on("GET", "/api/chat/threads", () => json([{ ...created, id: 9401, title: "Is CS 341 hard?" }, { ...created, id: 9400, title: "Is CS 341 hard?" }, ...threads]));
    const { result } = renderDataHook(() => useCreateChatThread(), { backend });
    expect((await act(() => result.current.mutateAsync({ title: "Is CS 341 hard?" }))).id).toBe(9401);
  });

  it("reads the stored turn from the thread for a send, an answer or a failed turn alike", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    const at = "2026-11-19 15:00:00.000000+00:00";
    let status = "ok";
    backend.on("POST", "/api/chat/message", () => json({ thread_id: "?" }));
    backend.on("GET", `/api/chat/threads/${THREAD}`, () =>
      json({
        ...thread9301,
        messages: [
          ...thread9301.messages,
          { id: 99001, role: "user", content: SEND.message, tool_calls: [], created_at: at, status },
          { id: 99002, role: "assistant", content: "Stored reply.", tool_calls: [], created_at: at, status },
        ],
      }),
    );
    const { result } = renderDataHook(() => useChatSend(), { backend });
    expect(await act(() => result.current.mutateAsync(SEND))).toMatchObject({ kind: "answer", messageId: 99002, text: "Stored reply.", proposals: [] });
    status = "error";
    expect(await act(() => result.current.mutateAsync(SEND))).toEqual({ kind: "unanswered", threadId: THREAD, messageId: 99002, reason: "error" });
  });

  it("leaves the reply unread when the thread’s newest turn is not the message sent, never showing the previous turn’s reply as its answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    // A warm-up notice stores nothing; this one also failed its schema, so the thread is read instead.
    backend.on("POST", "/api/chat/message", () => json({ ...warmingUp, thread_id: "?" }));
    backend.on("GET", `/api/chat/threads/${THREAD}`, () => json(thread9301));
    const { result } = renderDataHook(() => useChatSend(), { backend });
    expect(await act(() => result.current.mutateAsync(SEND))).toEqual({ kind: "unread", threadId: THREAD });
  });

  it("settles a send as sent with a reply it cannot read when the thread fails the same schema, never as failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    const at = "2026-11-19 15:00:00.000000+00:00";
    // The tool calls' shape changed on the backend: in the send's answer and in the stored thread alike.
    const reply = { id: 99002, role: "assistant", content: "Stored reply.", tool_calls: "drifted", created_at: at, status: "ok" };
    backend.on("POST", "/api/chat/message", () => json({ ...plainReply, tool_calls: "drifted" }));
    backend.on("GET", `/api/chat/threads/${THREAD}`, () => json({ ...thread9301, messages: [...thread9301.messages, reply] }));
    const { result } = renderDataHook(() => useChatSend(), { backend });
    expect(await act(() => result.current.mutateAsync(SEND))).toEqual({ kind: "unread", threadId: THREAD });
    expect(backend.callsTo("POST", "/api/chat/message")).toHaveLength(1);
  });
});

describe("useChatSend", () => {
  /** A reply after the last message of the thread fixture. */
  const LATER_REPLY = { ...plainReply, message_id: Math.max(...thread9301.messages.map((message) => message.id)) + 2 };
  const THREAD_PATH = `/api/chat/threads/${THREAD}`;

  /**
   * Thread 9301 on the server, which saves the question and `LATER_REPLY` once `answer()` is
   * called, and thread 1, another chat the student can switch to.
   */
  function threadsOnServer(backend: FakeBackend) {
    let answered = false;
    const exchange = [
      { id: LATER_REPLY.message_id - 1, role: "user", content: SEND.message, tool_calls: [], created_at: "2026-11-19 15:00:00.000000+00:00" },
      { id: LATER_REPLY.message_id, role: "assistant", content: LATER_REPLY.ai_response, tool_calls: [], created_at: "2026-11-19 15:00:09.000000+00:00" },
    ];
    const thread = () => ({ ...thread9301, messages: answered ? [...thread9301.messages, ...exchange] : thread9301.messages });
    backend.on("GET", THREAD_PATH, () => json(thread()));
    backend.on("GET", "/api/chat/threads/1", () => json({ ...thread9301, id: 1, title: "Another chat" }));
    return {
      answer: () => {
        answered = true;
      },
      /** Thread 9301 as the server would send it now. */
      thread,
    };
  }

  /** Holds every later read of thread 9301 until the test resolves the returned body. */
  function holdThreadReads(backend: FakeBackend) {
    const body = deferred<unknown>();
    backend.on("GET", THREAD_PATH, (call) => abortable(call, body.promise.then((value) => json(value))));
    return body;
  }

  const cachedMessageIds = (queryClient: ReturnType<typeof renderDataHook>["queryClient"]) =>
    queryClient.getQueryData<ChatThread>(queryKeys.chatThread(THREAD))?.messages.map((message) => message.id);
  const idsAfterReply = [...thread9301.messages.map((message) => message.id), LATER_REPLY.message_id - 1, LATER_REPLY.message_id];

  /** Lets every callback already queued run, so a send that waits on nothing has settled by then. */
  const flushPendingWork = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

  it("resolves only after the thread it was sent for is refetched, so the reply is cached with server ids by then (CH-14)", async () => {
    const backend = createFakeBackend();
    const server = threadsOnServer(backend);
    backend.on("POST", "/api/chat/message", () => {
      server.answer();
      return json(LATER_REPLY);
    });
    const view = renderDataHook(() => useChatThread(THREAD), { backend });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    const { result } = renderDataHook(() => useChatSend(), { backend, queryClient: view.queryClient });
    const refetched = holdThreadReads(backend);

    let resolved: { reply: ChatReply; cachedIds: number[] | undefined } | undefined;
    act(() => {
      void result.current.mutateAsync({ ...SEND, attachments: ["[System Note: ...]"] }).then((reply) => {
        resolved = { reply, cachedIds: cachedMessageIds(view.queryClient) };
      });
    });
    await waitFor(() => expect(backend.callsTo("GET", THREAD_PATH)).toHaveLength(2));
    await flushPendingWork();
    expect(resolved).toBeUndefined();
    expect(result.current.isPending).toBe(true);

    refetched.resolve(server.thread());
    await waitFor(() => expect(resolved).toBeDefined());
    expect(resolved?.reply).toMatchObject({ kind: "answer", threadId: THREAD, messageId: LATER_REPLY.message_id });
    expect(resolved?.cachedIds).toEqual(idsAfterReply);
    expect(backend.callsTo("POST", "/api/chat/message")[0]?.body).toEqual({
      message: "Is CS 341 hard?",
      thread_id: THREAD,
      attachments: ["[System Note: ...]"],
    });
  });

  it("reads a new chat’s thread again when the reply comes during its first read, which the server may have answered before saving the reply (CH-11, CH-14)", async () => {
    const backend = createFakeBackend();
    const server = threadsOnServer(backend);
    const firstRead = deferred<unknown>();
    backend.on("GET", THREAD_PATH, (call) =>
      backend.callsTo("GET", THREAD_PATH).length === 1 ? abortable(call, firstRead.promise.then((value) => json(value))) : json(server.thread()),
    );
    backend.on("POST", "/api/chat/message", () => {
      server.answer();
      return json(LATER_REPLY);
    });
    // The page has just opened the thread the composer made: its first read is still on its way.
    const view = renderDataHook(() => useChatThread(THREAD), { backend });
    await waitFor(() => expect(backend.callsTo("GET", THREAD_PATH)).toHaveLength(1));
    const { result } = renderDataHook(() => useChatSend(), { backend, queryClient: view.queryClient });

    let sending: Promise<unknown> = Promise.resolve();
    act(() => {
      sending = result.current.mutateAsync(SEND);
    });
    await waitFor(() => expect(backend.callsTo("POST", "/api/chat/message")).toHaveLength(1));
    // The first read answers late, with the thread as it was before the question.
    firstRead.resolve(thread9301);
    await act(() => sending);

    expect(backend.callsTo("GET", THREAD_PATH)[0]?.signal?.aborted).toBe(true);
    expect(cachedMessageIds(view.queryClient)).toEqual(idsAfterReply);
    await waitFor(() => expect(view.result.current.data?.messages.map((message) => message.id)).toEqual(idsAfterReply));
  });

  it("puts the reply into the cache of the thread it was sent for after the student switched to another (CH-14)", async () => {
    const backend = createFakeBackend();
    const server = threadsOnServer(backend);
    const response = deferred<Response>();
    backend.on("POST", "/api/chat/message", () => response.promise);
    const view = renderDataHook((threadId: number) => useChatThread(threadId), { backend }, THREAD);
    await waitFor(() => expect(view.result.current.data?.id).toBe(THREAD));
    const { result } = renderDataHook(() => useChatSend(), { backend, queryClient: view.queryClient });

    let sending: Promise<unknown> = Promise.resolve();
    act(() => {
      sending = result.current.mutateAsync(SEND);
    });
    view.rerender(1);
    await waitFor(() => expect(view.result.current.data?.id).toBe(1));
    server.answer();
    response.resolve(json(LATER_REPLY));
    await act(() => sending);

    expect(backend.callsTo("GET", THREAD_PATH)).toHaveLength(2);
    expect(cachedMessageIds(view.queryClient)).toEqual(idsAfterReply);
  });

  it("checks the thread it was sent for after a timeout, also when another thread is open (CH-21)", async () => {
    vi.useFakeTimers();
    const backend = createFakeBackend();
    const server = threadsOnServer(backend);
    backend.on("POST", "/api/chat/message", (call) => abortable(call, new Promise(() => undefined)));
    const view = renderDataHook((threadId: number) => useChatThread(threadId), { backend }, THREAD);
    await vi.waitFor(() => expect(view.result.current.data?.id).toBe(THREAD));
    const { result } = renderDataHook(() => useChatSend(), { backend, queryClient: view.queryClient });

    let failure: unknown;
    act(() => {
      result.current.mutateAsync(SEND).catch((error: unknown) => {
        failure = error;
      });
    });
    view.rerender(1);
    await vi.waitFor(() => expect(view.result.current.data?.id).toBe(1));
    // The server finishes the answer after the client has stopped waiting for it.
    server.answer();
    await act(() => vi.advanceTimersByTimeAsync(70_000));

    await vi.waitFor(() => expect(failure).toMatchObject({ kind: "timeout" }));
    expect(cachedMessageIds(view.queryClient)).toEqual(idsAfterReply);
  });

  it("reports a timeout only after the thread has been checked for a late answer (CH-21, BUG-06)", async () => {
    vi.useFakeTimers();
    const backend = createFakeBackend();
    const server = threadsOnServer(backend);
    backend.on("POST", "/api/chat/message", (call) => abortable(call, new Promise(() => undefined)));
    const view = renderDataHook(() => useChatThread(THREAD), { backend });
    await vi.waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    const { result } = renderDataHook(() => useChatSend(), { backend, queryClient: view.queryClient });
    const checked = holdThreadReads(backend);

    let reported: { error: unknown; cachedIds: number[] | undefined } | undefined;
    act(() => {
      void result.current.mutateAsync(SEND).catch((error: unknown) => {
        reported = { error, cachedIds: cachedMessageIds(view.queryClient) };
      });
    });
    await act(() => vi.advanceTimersByTimeAsync(69_999));
    expect(backend.callsTo("GET", THREAD_PATH)).toHaveLength(1);
    // The server finishes the answer after the client has stopped waiting for it.
    server.answer();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await vi.waitFor(() => expect(backend.callsTo("GET", THREAD_PATH)).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(reported).toBeUndefined();
    expect(result.current.isPending).toBe(true);

    checked.resolve(server.thread());
    await vi.waitFor(() => expect(reported).toBeDefined());
    expect(reported?.error).toMatchObject({ kind: "timeout" });
    expect(reported?.cachedIds).toEqual(idsAfterReply);
  });

  it("refreshes the thread list after the first reply in a thread it does not list yet (CH-11)", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/chat/message", () => json(plainReply));
    backend.on("GET", "/api/chat/threads", () => json(threads));
    const list = renderDataHook(() => useChatThreads(), { backend });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    const { result } = renderDataHook(() => useChatSend(), { backend, queryClient: list.queryClient });

    await act(() => result.current.mutateAsync({ ...SEND, threadId: 1 }));
    await waitFor(() => expect(backend.callsTo("GET", "/api/chat/threads")).toHaveLength(2));
  });

  it("does not touch any thread for the warm-up notice (CH-25)", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/chat/message", () => json(warmingUp));
    const { result, queryClient } = renderDataHook(() => useChatSend(), { backend });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const reply = await act(() => result.current.mutateAsync(SEND));

    expect(reply).toEqual({ kind: "warmingUp", notice: warmingUp.ai_response });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([queryKeys.usage()]);
  });

  it("passes a usage limit through with the server’s sentence (CH-19)", async () => {
    const backend = createFakeBackend();
    const { body } = errorResponses["429-thread-locked"];
    backend.on("POST", "/api/chat/message", () => json(body, 429));
    const { result } = renderDataHook(() => useChatSend(), { backend });
    await act(async () => {
      await expect(result.current.mutateAsync(SEND)).rejects.toMatchObject({ kind: "quota", code: "thread_locked", serverMessage: body.detail.message });
    });
  });

  it("lets any component see the messages still on their way (CH-17)", async () => {
    const backend = createFakeBackend();
    const answer = deferred<Response>();
    backend.on("POST", "/api/chat/message", () => answer.promise);
    backend.on("GET", `/api/chat/threads/${THREAD}`, () => json({ ...thread9301, id: THREAD }));
    const sender = renderDataHook(() => useChatSend(), { backend });
    const elsewhere = renderDataHook(() => usePendingChatSends(), { backend, queryClient: sender.queryClient });
    expect(elsewhere.result.current).toEqual([]);

    act(() => sender.result.current.mutate(SEND));
    await waitFor(() => expect(elsewhere.result.current).toEqual([SEND]));
    sender.unmount();

    answer.resolve(json(plainReply));
    await waitFor(() => expect(elsewhere.result.current).toEqual([]));
  });
});

describe("useDeleteChatThread", () => {
  it("drops the thread from the list and forgets its messages, even if it was already gone", async () => {
    const backend = createFakeBackend();
    const deleted = new Set<string>();
    backend.on("GET", "/api/chat/threads", () => json(threads.filter((thread) => !deleted.has(`/api/chat/threads/${thread.id}`))));
    backend.on("DELETE", /^\/api\/chat\/threads\/\d+$/, (call) => {
      deleted.add(call.path);
      return json({ detail: "Thread not found" }, 404);
    });
    const list = renderDataHook(() => useChatThreads(), { backend });
    await waitFor(() => expect(list.result.current.data).toHaveLength(threads.length));
    const [first] = threads;
    if (first === undefined) throw new Error("The fixture has no threads");
    list.queryClient.setQueryData(queryKeys.chatThread(first.id), { id: first.id });
    const { result } = renderDataHook(() => useDeleteChatThread(), { backend, queryClient: list.queryClient });

    await act(() => result.current.mutateAsync(first.id));

    await waitFor(() => expect(list.result.current.data?.some((thread) => thread.id === first.id)).toBe(false));
    expect(list.queryClient.getQueryData(queryKeys.chatThread(first.id))).toBeUndefined();
  });
});
