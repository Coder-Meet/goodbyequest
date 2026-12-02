import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import assist from "@/demo/fixtures/authed/schedule-ai-assist-response.json";
import messages from "@/demo/fixtures/authed/schedule-ai-thread-9310-messages.json";
import threads from "@/demo/fixtures/authed/schedule-ai-threads.json";
import errorResponses from "@/demo/fixtures/authed/error-responses.json";
import { queryKeys } from "../queryKeys";
import { abortable, createFakeBackend, deferred, json, renderDataHook } from "../testing";
import {
  type ScheduleAiSendVariables,
  useDeleteScheduleAiThread,
  usePendingScheduleAiSends,
  useScheduleAiMessages,
  useScheduleAiSend,
  useScheduleAiThreads,
} from "./scheduleAi";

const SEND: ScheduleAiSendVariables = {
  scheduleId: 412,
  message: "Resolve conflicts",
  scheduleNames: ["Plan A", "Backup"],
  attachments: [],
  threadId: null,
};

describe("a Schedule AI send whose answer cannot be read (the server stored the turn)", () => {
  it("reads the turn from the newest thread for a new conversation, and from its own thread otherwise", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    const at = "2026-11-19 15:00:00.000000+00:00";
    backend.on("POST", "/api/schedules/412/ai-assist", () => json({ response: 7 }));
    backend.on("GET", "/api/schedules/412/ai-threads", () => json([...threads, { ...threads[0], id: 9330 }]));
    const stored = (status: string) => ({
      ...messages,
      messages: [...messages.messages, { id: 99101, role: "user", content: "Resolve conflicts", created_at: at, status }, { id: 99102, role: "assistant", content: "Stored.", created_at: at, status }],
    });
    backend.on("GET", "/api/schedules/412/ai-threads/9330/messages", () => json({ ...stored("ok"), thread_id: 9330 }));
    backend.on("GET", "/api/schedules/412/ai-threads/9310/messages", () => json(stored("timeout")));
    const { result } = renderDataHook(() => useScheduleAiSend(), { backend });

    expect(await act(() => result.current.mutateAsync(SEND))).toMatchObject({ kind: "answer", threadId: 9330, text: "Stored.", proposals: [] });
    expect(await act(() => result.current.mutateAsync({ ...SEND, threadId: 9310 }))).toEqual({ kind: "unanswered", threadId: 9310, reason: "timeout" });
  });

  it("leaves the reply unread when the conversation’s newest turn is not the message sent, never showing the previous turn’s reply as its answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/ai-assist", () => json({ response: 7 }));
    // The conversation as it was: this message is not in it.
    backend.on("GET", "/api/schedules/412/ai-threads/9310/messages", () => json(messages));
    const { result } = renderDataHook(() => useScheduleAiSend(), { backend });
    expect(await act(() => result.current.mutateAsync({ ...SEND, threadId: 9310 }))).toEqual({ kind: "unread", threadId: 9310 });
  });

  it("settles the turn as sent with a reply it cannot read when the re-reads fail the same schema, never as failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    // A field the answer and the stored conversation share drifts to a shape the schemas refuse.
    backend.on("POST", "/api/schedules/412/ai-assist", () => json({ ...assist, messages_remaining: "?" }));
    backend.on("GET", "/api/schedules/412/ai-threads", () => json(threads.map((thread) => ({ ...thread, message_count: "?" }))));
    backend.on("GET", "/api/schedules/412/ai-threads/9310/messages", () => json({ ...messages, messages_remaining: "?" }));
    const { result } = renderDataHook(() => useScheduleAiSend(), { backend });

    expect(await act(() => result.current.mutateAsync(SEND))).toEqual({ kind: "unread", threadId: null });
    expect(await act(() => result.current.mutateAsync({ ...SEND, threadId: 9310 }))).toEqual({ kind: "unread", threadId: 9310 });
    expect(backend.callsTo("POST", "/api/schedules/412/ai-assist")).toHaveLength(2);
  });
});

describe("Schedule AI history", () => {
  it("lists one schedule’s threads, and nothing without a schedule", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/schedules/412/ai-threads", () => json(threads));
    const noSchedule: { scheduleId: number | null } = { scheduleId: null };
    const { result, rerender } = renderDataHook(({ scheduleId }: { scheduleId: number | null }) => useScheduleAiThreads(scheduleId), { backend }, noSchedule);
    expect(backend.calls).toHaveLength(0);

    rerender({ scheduleId: 412 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(threads.length);
  });

  it("loads a past thread’s messages only when both ids are known", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/schedules/412/ai-threads/9310/messages", () => json(messages));
    const noThread: { thread: number | null } = { thread: null };
    const { result, rerender } = renderDataHook(
      ({ thread }: { thread: number | null }) => useScheduleAiMessages(412, thread),
      { backend },
      noThread,
    );
    expect(backend.calls).toHaveLength(0);
    rerender({ thread: 9310 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.threadId).toBe(9310);
  });
});

describe("useScheduleAiSend", () => {
  it("starts a thread when it has none, continues one when it has one, and refreshes the history (AI-07, AI-20)", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/schedules/412/ai-assist", () => json(assist));
    backend.on("GET", "/api/schedules/412/ai-threads", () => json(threads));
    const history = renderDataHook(() => useScheduleAiThreads(412), { backend });
    await waitFor(() => expect(history.result.current.isSuccess).toBe(true));
    const { result } = renderDataHook(() => useScheduleAiSend(), { backend, queryClient: history.queryClient });

    const reply = await act(() => result.current.mutateAsync(SEND));
    await act(() => result.current.mutateAsync({ ...SEND, threadId: reply.threadId }));

    const bodies = backend.callsTo("POST", "/api/schedules/412/ai-assist").map((call) => call.body);
    expect(bodies[0]).toEqual({ message: "Resolve conflicts", schedule_names: ["Plan A", "Backup"], attachments: [] });
    expect(bodies[1]).toMatchObject({ thread_id: 9310 });
    expect(reply.kind === "answer" ? reply.proposals.map((proposal) => proposal.action) : []).toEqual(["swap"]);
    expect(backend.callsTo("GET", "/api/schedules/412/ai-threads")).toHaveLength(3);
  });

  it("reloads the history before reporting a failure, also while the thread list is closed, so a retry continues the thread the server made (AI-19, BE-01)", async () => {
    const backend = createFakeBackend();
    const failure = deferred<Response>();
    backend.on("POST", "/api/schedules/412/ai-assist", () => failure.promise);
    backend.on("GET", "/api/schedules/412/ai-threads", () => json(threads));
    const history = renderDataHook(() => useScheduleAiThreads(412), { backend });
    await waitFor(() => expect(history.result.current.isSuccess).toBe(true));
    history.unmount();
    const { result } = renderDataHook(() => useScheduleAiSend(), { backend, queryClient: history.queryClient });

    let reported = false;
    act(() => {
      result.current.mutateAsync(SEND).catch(() => {
        reported = backend.callsTo("GET", "/api/schedules/412/ai-threads").length === 2;
      });
    });
    failure.resolve(new Response(errorResponses["500-unhandled"].body, { status: 500 }));

    await waitFor(() => expect(result.current.error).toMatchObject({ kind: "server" }));
    expect(reported).toBe(true);
  });

  it("reads the history again when the reply comes during its first read, which may predate the thread the message made (AI-20)", async () => {
    const backend = createFakeBackend();
    const firstRead = deferred<Response>();
    backend.on("GET", "/api/schedules/412/ai-threads", (call) =>
      backend.callsTo("GET", "/api/schedules/412/ai-threads").length === 1 ? abortable(call, firstRead.promise) : json(threads),
    );
    backend.on("POST", "/api/schedules/412/ai-assist", () => json(assist));
    const history = renderDataHook(() => useScheduleAiThreads(412), { backend });
    await waitFor(() => expect(backend.callsTo("GET", "/api/schedules/412/ai-threads")).toHaveLength(1));
    const { result } = renderDataHook(() => useScheduleAiSend(), { backend, queryClient: history.queryClient });

    let sending: Promise<unknown> = Promise.resolve();
    act(() => {
      sending = result.current.mutateAsync(SEND);
    });
    await waitFor(() => expect(backend.callsTo("POST", "/api/schedules/412/ai-assist")).toHaveLength(1));
    // The first read answers late, with the list as it was before the message made thread 9310.
    firstRead.resolve(json(threads.filter((thread) => thread.id !== assist.thread_id)));
    await act(() => sending);

    expect(backend.callsTo("GET", "/api/schedules/412/ai-threads")[0]?.signal?.aborted).toBe(true);
    await waitFor(() => expect(history.result.current.data?.some((thread) => thread.id === assist.thread_id)).toBe(true));
  });

  it("lets any component see the messages still on their way (AI-16)", async () => {
    const backend = createFakeBackend();
    const answer = deferred<Response>();
    backend.on("POST", "/api/schedules/412/ai-assist", () => answer.promise);
    backend.on("GET", "/api/schedules/412/ai-threads", () => json(threads));
    const sender = renderDataHook(() => useScheduleAiSend(), { backend });
    const panel = renderDataHook(() => usePendingScheduleAiSends(), { backend, queryClient: sender.queryClient });

    act(() => sender.result.current.mutate(SEND));
    await waitFor(() => expect(panel.result.current).toEqual([SEND]));
    answer.resolve(json(assist));
    await waitFor(() => expect(panel.result.current).toEqual([]));
  });
});

describe("useDeleteScheduleAiThread (AI-12)", () => {
  it("removes the row and forgets the thread’s messages", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/schedules/412/ai-threads", () => json(threads));
    backend.on("DELETE", "/api/chat/threads/9310", () => json({ deleted: true }));
    const history = renderDataHook(() => useScheduleAiThreads(412), { backend });
    await waitFor(() => expect(history.result.current.data?.map((thread) => thread.id)).toEqual([9310]));
    history.queryClient.setQueryData(queryKeys.scheduleAiThread(412, 9310), { threadId: 9310 });
    const { result } = renderDataHook(() => useDeleteScheduleAiThread(), { backend, queryClient: history.queryClient });

    await act(() => result.current.mutateAsync({ scheduleId: 412, threadId: 9310 }));

    await waitFor(() => expect(history.result.current.data?.some((thread) => thread.id === 9310)).toBe(false));
    expect(history.queryClient.getQueryData(queryKeys.scheduleAiThread(412, 9310))).toBeUndefined();
  });

  it("cancels a history request already in flight, so its older answer cannot bring the row back", async () => {
    const backend = createFakeBackend();
    const oldAnswer = deferred<Response>();
    backend.on("GET", "/api/schedules/412/ai-threads", (call) =>
      backend.callsTo("GET", "/api/schedules/412/ai-threads").length === 1 ? json(threads) : abortable(call, oldAnswer.promise),
    );
    backend.on("DELETE", "/api/chat/threads/9310", () => json({ deleted: true }));
    const history = renderDataHook(() => useScheduleAiThreads(412), { backend });
    await waitFor(() => expect(history.result.current.isSuccess).toBe(true));
    // Read once, so the hook re-renders when it changes (TanStack tracks only the fields read).
    expect(history.result.current.isFetching).toBe(false);
    act(() => {
      void history.result.current.refetch();
    });
    await waitFor(() => expect(history.result.current.isFetching).toBe(true));
    const { result } = renderDataHook(() => useDeleteScheduleAiThread(), { backend, queryClient: history.queryClient });

    await act(() => result.current.mutateAsync({ scheduleId: 412, threadId: 9310 }));
    expect(backend.callsTo("GET", "/api/schedules/412/ai-threads")[1]?.signal?.aborted).toBe(true);
    oldAnswer.resolve(json(threads));
    await waitFor(() => expect(history.result.current.isFetching).toBe(false));

    expect(history.result.current.data?.some((thread) => thread.id === 9310)).toBe(false);
  });
});
