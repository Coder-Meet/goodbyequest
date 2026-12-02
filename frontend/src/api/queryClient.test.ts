import { afterEach, describe, expect, it, vi } from "vitest";
import { notify } from "@/lib/notify";
import { ApiError } from "./errors";
import { createQueryClient, queryRetryDelay, shouldRetryQuery } from "./queryClient";

afterEach(() => {
  vi.useRealTimers();
});

describe("shouldRetryQuery", () => {
  it.each(["network", "timeout", "server", "rate_limited"] as const)("retries %s twice, then stops", (kind) => {
    const error = new ApiError({ kind });
    expect(shouldRetryQuery(0, error)).toBe(true);
    expect(shouldRetryQuery(1, error)).toBe(true);
    expect(shouldRetryQuery(2, error)).toBe(false);
  });

  it.each(["aborted", "unauthorized", "forbidden", "not_found", "conflict", "validation", "quota", "contract"] as const)(
    "never retries %s",
    (kind) => {
      expect(shouldRetryQuery(0, new ApiError({ kind }))).toBe(false);
    },
  );

  it("never retries something that is not an ApiError", () => {
    expect(shouldRetryQuery(0, new Error("boom"))).toBe(false);
  });
});

describe("queryRetryDelay", () => {
  it("waits as long as the server asked, up to half a minute", () => {
    expect(queryRetryDelay(0, new ApiError({ kind: "rate_limited", retryAfterMs: 7000 }))).toBe(7000);
    expect(queryRetryDelay(0, new ApiError({ kind: "rate_limited", retryAfterMs: 3_600_000 }))).toBe(30_000);
  });

  it("backs off exponentially up to a cap, plus jitter", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const error = new ApiError({ kind: "server" });
    expect(queryRetryDelay(0, error)).toBe(1150);
    expect(queryRetryDelay(1, error)).toBe(2150);
    expect(queryRetryDelay(10, error)).toBe(8150);
  });
});

describe("createQueryClient", () => {
  it("applies the app defaults", () => {
    const { queries, mutations } = createQueryClient().getDefaultOptions();
    expect(queries).toMatchObject({ staleTime: 30_000, gcTime: 300_000, retry: shouldRetryQuery });
    expect(mutations).toMatchObject({ retry: false });
  });

  it("gives each caller its own cache", () => {
    const first = createQueryClient();
    first.setQueryData(["terms"], "cached");
    expect(createQueryClient().getQueryData(["terms"])).toBeUndefined();
  });
});

describe("cache-level error toasts (map 5.5, 5.10)", () => {
  const fail = (error: Error) => () => Promise.reject(error);
  const SERVER = new ApiError({ kind: "server", status: 500 });

  async function failRefetch(client: ReturnType<typeof createQueryClient>, key: string, error: Error, meta = {}) {
    client.setQueryData([key], "on screen");
    await client.fetchQuery({ queryKey: [key], queryFn: fail(error), retry: false, staleTime: 0, meta }).catch(() => undefined);
  }

  it("shows one toast when a refetch fails while data is on screen, and keeps the data", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const client = createQueryClient();
    await failRefetch(client, "schedules", SERVER);
    expect(toast).toHaveBeenCalledWith(SERVER);
    expect(client.getQueryData(["schedules"])).toBe("on screen");
  });

  it("stays quiet when nothing is on screen: the page shows the error in place", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    await createQueryClient()
      .fetchQuery({ queryKey: ["first"], queryFn: fail(SERVER), retry: false })
      .catch(() => undefined);
    expect(toast).not.toHaveBeenCalled();
  });

  it.each([
    ["a silent query", SERVER, { silent: true }],
    ["a cancellation", new ApiError({ kind: "aborted" }), {}],
    ["an expired session (one dialog, G-09)", new ApiError({ kind: "unauthorized", status: 401 }), {}],
  ])("shows no toast for %s", async (_name, error, meta) => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    await failRefetch(createQueryClient(), "watchlist", error, meta);
    expect(toast).not.toHaveBeenCalled();
  });

  it("shows the same message once for failures that come together, and again later", async () => {
    vi.useFakeTimers();
    const toast = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const client = createQueryClient();
    await failRefetch(client, "a", SERVER);
    await failRefetch(client, "b", new ApiError({ kind: "server", status: 503 }));
    await failRefetch(client, "c", new ApiError({ kind: "network" }));
    expect(toast).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(5_000);
    await failRefetch(client, "d", SERVER);
    expect(toast).toHaveBeenCalledTimes(3);
  });

  it("shows a failed mutation’s message unless the mutation is silent", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const client = createQueryClient();
    const run = (meta: { silent?: boolean }, error: Error) =>
      client.getMutationCache().build(client, { mutationFn: fail(error), meta }).execute(undefined).catch(() => undefined);

    await run({}, SERVER);
    await run({ silent: true }, new ApiError({ kind: "quota", serverMessage: "Limit." }));
    await run({}, new ApiError({ kind: "unauthorized", status: 401 }));

    expect(toast.mock.calls).toEqual([[SERVER]]);
  });
});
