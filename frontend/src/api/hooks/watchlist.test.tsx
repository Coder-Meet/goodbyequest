import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import watchlistFixture from "@/demo/fixtures/authed/watchlist.json";
import { notify } from "@/lib/notify";
import type { WatchlistItem } from "@/domain/watchlist";
import { normalizeSection } from "@/domain/section";
import { createQueryClient } from "../queryClient";
import { queryKeys } from "../queryKeys";
import { abortable, createFakeBackend, createTestQueryClient, deferred, json, renderDataHook } from "../testing";
import { useAddToWatchlist, useRemoveFromWatchlist, useSetNotify, useWatchlist } from "./watchlist";

const SECTION = normalizeSection(6073, {
  course_id: "CS 479",
  section_code: "1",
  professor: "TBA",
  day_pattern: "MW",
  start_time: "10:00",
  end_time: "11:20",
  location: "UW U",
  seats_current: 70,
  seats_capacity: 70,
});

async function loadedList() {
  const backend = createFakeBackend();
  backend.on("GET", "/api/watchlist", () => json(watchlistFixture));
  const queryClient = createTestQueryClient();
  const list = renderDataHook(() => useWatchlist("1271"), { backend, queryClient });
  await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
  return { backend, queryClient, list };
}

const cached = (queryClient: ReturnType<typeof createTestQueryClient>) =>
  queryClient.getQueryData<WatchlistItem[]>(queryKeys.watchlist("1271"));

/**
 * The student comes back to the tab: starts a focus refetch whose answer, once the test releases
 * it, is the watchlist from before any change.
 */
async function startFocusRefetch({ backend, list }: Awaited<ReturnType<typeof loadedList>>) {
  const oldAnswer = deferred<unknown>();
  backend.on("GET", "/api/watchlist", (call) => abortable(call, oldAnswer.promise.then((body) => json(body))));
  expect(list.result.current.isFetching).toBe(false);
  act(() => {
    window.dispatchEvent(new Event("visibilitychange"));
  });
  await waitFor(() => expect(list.result.current.isFetching).toBe(true));
  const [, refetch] = backend.callsTo("GET", "/api/watchlist");
  if (refetch === undefined) throw new Error("The focus refetch was not sent");
  return { refetch, releaseOldAnswer: () => oldAnswer.resolve(watchlistFixture) };
}

/** A request the server never answers: the change stays pending, so no settle refetch runs. */
const unanswered = () => new Promise<Response>(() => undefined);

describe("useWatchlist", () => {
  it("loads the term’s items and refetches whenever the window regains focus (WL-01, WL-20)", async () => {
    const { backend, list } = await loadedList();
    expect(backend.calls[0]?.url.searchParams.get("term")).toBe("1271");
    expect(list.result.current.data?.map((item) => item.alert)).toEqual(["armed", "armed", "off", "sent"]);
    expect(list.result.current.dataUpdatedAt).toBeGreaterThan(0);

    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(backend.calls).toHaveLength(2));
  });

  it("reports a failed load as an error, never as an empty watchlist (WL-07)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/watchlist", () => Promise.reject(new TypeError("Failed to fetch")));
    const { result } = renderDataHook(() => useWatchlist("1271"), { backend });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });
});

describe("useAddToWatchlist (CO-34)", () => {
  it("watches a section in the term and refetches that term’s list", async () => {
    const { backend, queryClient } = await loadedList();
    backend.on("POST", "/api/watchlist", () => json({ added: true }));
    const { result } = renderDataHook(() => useAddToWatchlist(), { backend, queryClient });

    const outcome = await act(() => result.current.mutateAsync({ section: SECTION, termCode: "1271" }));

    expect(outcome).toBe("added");
    expect(backend.callsTo("POST", "/api/watchlist")[0]?.body).toEqual({ section_id: 6073, course_id: "CS 479", term_code: "1271" });
    await waitFor(() => expect(backend.callsTo("GET", "/api/watchlist")).toHaveLength(2));
  });

  it("treats a section already watched as done, not as an error", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/watchlist", () => json({ detail: "Already in watchlist" }, 409));
    const { result } = renderDataHook(() => useAddToWatchlist(), { backend });
    expect(await act(() => result.current.mutateAsync({ section: SECTION, termCode: "1271" }))).toBe("alreadyWatching");
  });

  it("shows the server’s own sentence when the watchlist is full", async () => {
    const toast = vi.spyOn(notify, "error");
    const backend = createFakeBackend();
    backend.on("POST", "/api/watchlist", () => json({ detail: "Watchlist limit reached (5 max). Remove an item first." }, 429));
    const { result } = renderDataHook(() => useAddToWatchlist(), { backend, queryClient: createQueryClient() });

    await act(async () => {
      await expect(result.current.mutateAsync({ section: SECTION, termCode: "1271" })).rejects.toMatchObject({ kind: "quota" });
    });
    expect(toast).toHaveBeenCalledTimes(1);
    const [shown] = toast.mock.calls[0] ?? [];
    expect(shown).toMatchObject({ serverMessage: "Watchlist limit reached (5 max). Remove an item first." });
  });
});

describe("useRemoveFromWatchlist (WL-18, WL-19)", () => {
  it("takes the card out when the server confirms, and counts an item already gone as removed", async () => {
    const { backend, queryClient } = await loadedList();
    backend.on("DELETE", "/api/watchlist/233", () => json({ detail: "Item not found" }, 404));
    backend.on("GET", "/api/watchlist", () => json(watchlistFixture.filter((item) => item.id !== 233)));
    const { result } = renderDataHook(() => useRemoveFromWatchlist(), { backend, queryClient });

    await act(() => result.current.mutateAsync({ itemId: 233, termCode: "1271" }));

    expect(cached(queryClient)?.map((item) => item.id)).toEqual([231, 228, 219]);
  });

  it("keeps the card, with the error, when the server refuses", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const { backend, queryClient } = await loadedList();
    backend.on("DELETE", "/api/watchlist/233", () => new Response("Internal Server Error", { status: 500 }));
    const { result } = renderDataHook(() => useRemoveFromWatchlist(), { backend, queryClient });

    await act(async () => {
      await expect(result.current.mutateAsync({ itemId: 233, termCode: "1271" })).rejects.toMatchObject({ kind: "server" });
    });
    expect(cached(queryClient)?.map((item) => item.id)).toContain(233);
  });

  it("never brings back an item removed while an earlier removal was still settling", async () => {
    const { backend, queryClient } = await loadedList();
    const first = deferred<Response>();
    backend.on("DELETE", "/api/watchlist/233", () => first.promise);
    backend.on("DELETE", "/api/watchlist/231", () => json({ deleted: true }));
    backend.on("GET", "/api/watchlist", () => json(watchlistFixture.filter((item) => ![233, 231].includes(item.id))));
    const one = renderDataHook(() => useRemoveFromWatchlist(), { backend, queryClient });
    const two = renderDataHook(() => useRemoveFromWatchlist(), { backend, queryClient });

    act(() => one.result.current.mutate({ itemId: 233, termCode: "1271" }));
    await act(() => two.result.current.mutateAsync({ itemId: 231, termCode: "1271" }));
    expect(backend.callsTo("GET", "/api/watchlist")).toHaveLength(1);
    expect(cached(queryClient)?.map((item) => item.id)).not.toContain(231);

    first.resolve(json({ deleted: true }));
    await waitFor(() => expect(backend.callsTo("GET", "/api/watchlist")).toHaveLength(2));
    expect(cached(queryClient)?.map((item) => item.id)).toEqual([228, 219]);
  });

  it("cancels a focus refetch in flight, so its older answer cannot bring a removed card back", async () => {
    const loaded = await loadedList();
    const { backend, queryClient, list } = loaded;
    // An earlier removal, still waiting on the server, holds back the settle refetch.
    backend.on("DELETE", "/api/watchlist/231", unanswered);
    backend.on("DELETE", "/api/watchlist/233", () => json({ deleted: true }));
    const earlier = renderDataHook(() => useRemoveFromWatchlist(), { backend, queryClient });
    const { result } = renderDataHook(() => useRemoveFromWatchlist(), { backend, queryClient });
    act(() => earlier.result.current.mutate({ itemId: 231, termCode: "1271" }));
    await waitFor(() => expect(backend.callsTo("DELETE", "/api/watchlist/231")).toHaveLength(1));
    const { refetch, releaseOldAnswer } = await startFocusRefetch(loaded);

    await act(() => result.current.mutateAsync({ itemId: 233, termCode: "1271" }));
    expect(refetch.signal?.aborted).toBe(true);

    releaseOldAnswer();
    await waitFor(() => expect(list.result.current.isFetching).toBe(false));
    expect(cached(queryClient)?.map((item) => item.id)).not.toContain(233);
  });
});

describe("useSetNotify (WL-14, WL-15)", () => {
  it("arms at once, sends the choice, and clears the 'sent' marker as the server does", async () => {
    const { backend, queryClient } = await loadedList();
    const answer = deferred<Response>();
    backend.on("POST", "/api/watchlist/219/notify", () => answer.promise);
    const { result } = renderDataHook(() => useSetNotify(), { backend, queryClient });

    act(() => result.current.mutate({ itemId: 219, enabled: true, termCode: "1271" }));
    await waitFor(() => expect(cached(queryClient)?.find((item) => item.id === 219)).toMatchObject({ alert: "armed", lastNotifiedAt: null }));
    expect(backend.callsTo("POST", "/api/watchlist/219/notify")[0]?.body).toEqual({ enabled: true });

    answer.resolve(json({ id: 219, notify_enabled: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("goes back to the previous state, with an error toast, when the server refuses", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const { backend, queryClient } = await loadedList();
    backend.on("POST", "/api/watchlist/233/notify", () => json({ detail: "Watchlist item not found" }, 404));
    // The refetch after the failure never answers, so only the rollback can restore the card.
    backend.on("GET", "/api/watchlist", (call) => abortable(call, new Promise(() => undefined)));
    const before = cached(queryClient)?.find((item) => item.id === 233);
    const { result } = renderDataHook(() => useSetNotify(), { backend, queryClient });

    await act(async () => {
      await expect(result.current.mutateAsync({ itemId: 233, enabled: false, termCode: "1271" })).rejects.toMatchObject({ kind: "not_found" });
    });
    expect(cached(queryClient)?.find((item) => item.id === 233)).toEqual(before);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("cancels a focus refetch in flight, so its older answer cannot flip the alert back (WL-15)", async () => {
    const loaded = await loadedList();
    const { backend, queryClient, list } = loaded;
    const { refetch, releaseOldAnswer } = await startFocusRefetch(loaded);
    backend.on("POST", "/api/watchlist/228/notify", unanswered);
    const { result } = renderDataHook(() => useSetNotify(), { backend, queryClient });
    const alertOf228 = () => cached(queryClient)?.find((item) => item.id === 228)?.alert;
    expect(alertOf228()).toBe("off");

    act(() => result.current.mutate({ itemId: 228, enabled: true, termCode: "1271" }));
    await waitFor(() => expect(alertOf228()).toBe("armed"));
    expect(refetch.signal?.aborted).toBe(true);

    releaseOldAnswer();
    await waitFor(() => expect(list.result.current.isFetching).toBe(false));
    expect(alertOf228()).toBe("armed");
  });
});
