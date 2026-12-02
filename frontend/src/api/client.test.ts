import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import errorResponses from "@/demo/fixtures/authed/error-responses.json";
import { type ApiClient, type ApiClientConfig, createApiClient, NoJsonBody, type TimeoutClass, type TokenGetter } from "./client";
import { ApiError, userMessage } from "./errors";
import { abortable, createFakeBackend, deferred, json, type RecordedCall, TEST_ORIGIN } from "./testing";

const pong = z.object({ pong: z.boolean() });

function setup(overrides: Partial<ApiClientConfig> = {}) {
  const backend = createFakeBackend();
  const getToken = vi.fn<TokenGetter>((options) => Promise.resolve(options?.forceRefresh === true ? "fresh" : "stale"));
  const onUnauthorized = vi.fn();
  const client: ApiClient = createApiClient({
    baseUrl: TEST_ORIGIN,
    getToken,
    onUnauthorized,
    fetchImpl: backend.fetchImpl,
    ...overrides,
  });
  return { backend, client, getToken, onUnauthorized };
}

const bearer = (call: RecordedCall | undefined) => call?.headers.get("Authorization") ?? null;

afterEach(() => {
  vi.useRealTimers();
});

describe("1. tokens (G-06)", () => {
  it("asks the session for a token on every authenticated request and sends it as a bearer token", async () => {
    const { backend, client, getToken } = setup();
    backend.on("GET", "/api/ping", () => json({ pong: true }));

    await client.request({ path: "/api/ping", schema: pong });
    await client.request({ path: "/api/ping", schema: pong });

    expect(getToken).toHaveBeenCalledTimes(2);
    expect(backend.calls.map(bearer)).toEqual(["Bearer stale", "Bearer stale"]);
  });

  it("sends public reads without a token and without waiting for one", async () => {
    const neverResolves = vi.fn<TokenGetter>(() => new Promise(() => undefined));
    const { backend, client } = setup({ getToken: neverResolves });
    backend.on("GET", "/api/ping", () => json({ pong: true }));

    await expect(client.request({ path: "/api/ping", schema: pong, auth: "none" })).resolves.toEqual({ pong: true });
    expect(neverResolves).not.toHaveBeenCalled();
    expect(bearer(backend.calls[0])).toBeNull();
  });

  it("sends an optional token when there is one, and the request anyway when there is none", async () => {
    const { backend, client, getToken } = setup();
    backend.on("GET", "/api/terms", () => json({ pong: true }));

    await client.request({ path: "/api/terms", schema: pong, auth: "optional" });
    getToken.mockResolvedValueOnce(null);
    await client.request({ path: "/api/terms", schema: pong, auth: "optional" });

    expect(backend.calls.map(bearer)).toEqual(["Bearer stale", null]);
  });

  it("refuses an authenticated request without a session instead of sending it", async () => {
    const { backend, client, getToken, onUnauthorized } = setup();
    getToken.mockResolvedValue(null);

    await expect(client.request({ path: "/api/schedules", schema: pong })).rejects.toMatchObject({ kind: "unauthorized" });
    expect(backend.calls).toHaveLength(0);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("reports a failure to get a token as a network problem", async () => {
    const { client, getToken } = setup();
    getToken.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(client.request({ path: "/api/schedules", schema: pong })).rejects.toMatchObject({ kind: "network" });
  });
});

describe("2. time budgets and cancellation (G-10)", () => {
  it.each([
    ["default", 20_000],
    ["live", 30_000],
    ["ai", 70_000],
    ["upload", 60_000],
  ] as const)("gives up on a %s call after %i ms", async (timeout: TimeoutClass, budget) => {
    vi.useFakeTimers();
    const { backend, client } = setup();
    backend.on("GET", "/api/slow", (call) => abortable(call, new Promise(() => undefined)));

    const outcome = client.request({ path: "/api/slow", schema: pong, timeout }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(budget - 1);
    expect(backend.calls[0]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const error = await outcome;
    expect(error).toMatchObject({ kind: "timeout", status: null });
    expect(userMessage(error)).toBe("Request timed out. Please try again.");
    expect(backend.calls[0]?.signal?.aborted).toBe(true);
  });

  it("counts reading the body against the budget", async () => {
    vi.useFakeTimers();
    const { backend, client } = setup();
    // Headers arrive at once; the body never finishes.
    backend.on("GET", "/api/slow", () => new Response(new ReadableStream({ start: () => undefined }), { status: 200 }));

    const outcome = client.request({ path: "/api/slow", schema: pong }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(outcome).resolves.toMatchObject({ kind: "timeout" });
  });

  it("reports a request the caller cancelled as aborted, never as a timeout", async () => {
    const { backend, client } = setup();
    backend.on("GET", "/api/slow", (call) => abortable(call, new Promise(() => undefined)));
    const controller = new AbortController();

    const outcome = client.request({ path: "/api/slow", schema: pong, signal: controller.signal });
    await vi.waitFor(() => expect(backend.calls).toHaveLength(1));
    controller.abort();

    await expect(outcome).rejects.toMatchObject({ kind: "aborted" });
    expect(backend.calls[0]?.signal?.aborted).toBe(true);
  });

  it("does not send a request whose caller has already cancelled it", async () => {
    const { backend, client } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(client.request({ path: "/api/ping", schema: pong, signal: controller.signal })).rejects.toMatchObject({
      kind: "aborted",
    });
    expect(backend.calls).toHaveLength(0);
  });

  it("covers waiting for the token too", async () => {
    vi.useFakeTimers();
    const { client } = setup({ getToken: () => new Promise(() => undefined) });
    const outcome = client.request({ path: "/api/ping", schema: pong }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(outcome).resolves.toMatchObject({ kind: "timeout" });
  });

  it("leaves no timer or listener behind once the request is done", async () => {
    vi.useFakeTimers();
    const { backend, client } = setup();
    backend.on("GET", "/api/ping", () => json({ pong: true }));
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");

    await client.request({ path: "/api/ping", schema: pong, signal: controller.signal });

    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("maps a failed fetch to a network error that keeps the browser’s error as its cause", async () => {
    const { backend, client } = setup();
    const failure = new TypeError("Failed to fetch");
    backend.on("GET", "/api/ping", () => Promise.reject(failure));

    const error = await client.request({ path: "/api/ping", schema: pong }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: "network", status: null, cause: failure });
    expect(userMessage(error)).toBe("Can’t reach the server. Check your connection and try again.");
  });
});

describe("3. a refused token (G-08, G-09)", () => {
  it("refreshes the token once and sends the request again", async () => {
    const { backend, client, getToken } = setup();
    backend.on("GET", "/api/ping", (call) => (bearer(call) === "Bearer fresh" ? json({ pong: true }) : json({ detail: "Token expired" }, 401)));

    await expect(client.request({ path: "/api/ping", schema: pong })).resolves.toEqual({ pong: true });
    expect(backend.calls.map(bearer)).toEqual(["Bearer stale", "Bearer fresh"]);
    expect(getToken).toHaveBeenLastCalledWith({ forceRefresh: true });
  });

  it("gives up after one retry, and reports the expired session once", async () => {
    const { backend, client, onUnauthorized } = setup();
    backend.on("GET", "/api/ping", () => json({ detail: "Token expired" }, 401, { "X-Token-Expired": "true" }));

    const error = await client.request({ path: "/api/ping", schema: pong }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ kind: "unauthorized", status: 401 });
    expect(backend.calls).toHaveLength(2);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("refreshes once for ten requests refused together, and reports the session once", async () => {
    const { backend, client, getToken, onUnauthorized } = setup();
    const gate = deferred<void>();
    backend.on("GET", "/api/ping", async (call) => {
      if (bearer(call) === "Bearer fresh") return json({ detail: "Token expired" }, 401);
      await gate.promise;
      return json({ detail: "Token expired" }, 401);
    });

    const outcomes = Array.from({ length: 10 }, () => client.request({ path: "/api/ping", schema: pong }).catch((error: unknown) => error));
    await vi.waitFor(() => expect(backend.calls).toHaveLength(10));
    gate.resolve();
    const errors = await Promise.all(outcomes);

    expect(getToken.mock.calls.filter(([options]) => options?.forceRefresh === true)).toHaveLength(1);
    expect(backend.calls).toHaveLength(20);
    expect(errors.every((error) => error instanceof ApiError && error.kind === "unauthorized")).toBe(true);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("reuses a refresh that finished before a slower refused request came back", async () => {
    const { backend, client, getToken } = setup();
    const slow = deferred<void>();
    let stale = 0;
    backend.on("GET", "/api/ping", async (call) => {
      if (bearer(call) === "Bearer fresh") return json({ pong: true });
      stale += 1;
      if (stale === 2) await slow.promise;
      return json({ detail: "Token expired" }, 401);
    });

    const first = client.request({ path: "/api/ping", schema: pong });
    const second = client.request({ path: "/api/ping", schema: pong });
    await first;
    slow.resolve();
    await second;

    expect(getToken.mock.calls.filter(([options]) => options?.forceRefresh === true)).toHaveLength(1);
  });

  it("makes a request that starts during a refresh wait for the new token", async () => {
    const refreshed = deferred<string | null>();
    const getToken = vi.fn<TokenGetter>((options) => (options?.forceRefresh === true ? refreshed.promise : Promise.resolve("stale")));
    const { backend, client } = setup({ getToken });
    backend.on("GET", "/api/ping", (call) => (bearer(call) === "Bearer fresh" ? json({ pong: true }) : json({ detail: "Token expired" }, 401)));

    const first = client.request({ path: "/api/ping", schema: pong });
    await vi.waitFor(() => expect(getToken).toHaveBeenCalledWith({ forceRefresh: true }));
    const second = client.request({ path: "/api/ping", schema: pong });
    refreshed.resolve("fresh");

    await expect(Promise.all([first, second])).resolves.toEqual([{ pong: true }, { pong: true }]);
    expect(backend.calls.map(bearer)).toEqual(["Bearer stale", "Bearer fresh", "Bearer fresh"]);
  });

  it("refreshes again when a token minted after the last refresh is refused (a second expiry in a long session)", async () => {
    let minted = 0;
    let current = "stale";
    const getToken = vi.fn<TokenGetter>((options) => {
      if (options?.forceRefresh === true) {
        minted += 1;
        current = `fresh-${minted}`;
      }
      return Promise.resolve(current);
    });
    const { backend, client, onUnauthorized } = setup({ getToken });
    let accepted = "fresh-1";
    backend.on("GET", "/api/ping", (call) => (bearer(call) === `Bearer ${accepted}` ? json({ pong: true }) : json({ detail: "Token expired" }, 401)));

    await expect(client.request({ path: "/api/ping", schema: pong })).resolves.toEqual({ pong: true });
    // The refreshed token expires in turn; the next request carries it and is refused.
    accepted = "fresh-2";
    await expect(client.request({ path: "/api/ping", schema: pong })).resolves.toEqual({ pong: true });

    expect(backend.calls.map(bearer)).toEqual(["Bearer stale", "Bearer fresh-1", "Bearer fresh-1", "Bearer fresh-2"]);
    expect(getToken.mock.calls.filter(([options]) => options?.forceRefresh === true)).toHaveLength(2);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("reports the session again after it has worked in between", async () => {
    const { backend, client, onUnauthorized } = setup();
    backend.on("GET", "/api/ping", () => json({ detail: "Token expired" }, 401));
    backend.on("GET", "/api/ok", () => json({ pong: true }));

    await client.request({ path: "/api/ping", schema: pong }).catch(() => undefined);
    await client.request({ path: "/api/ping", schema: pong }).catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    await client.request({ path: "/api/ok", schema: pong });
    await client.request({ path: "/api/ping", schema: pong }).catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
  });

  it("does not retry when the refresh brings no token", async () => {
    const getToken = vi.fn<TokenGetter>((options) => Promise.resolve(options?.forceRefresh === true ? null : "stale"));
    const { backend, client, onUnauthorized } = setup({ getToken });
    backend.on("GET", "/api/ping", () => json({ detail: "Token expired" }, 401));

    await expect(client.request({ path: "/api/ping", schema: pong })).rejects.toMatchObject({ kind: "unauthorized" });
    expect(backend.calls).toHaveLength(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("keeps the retry’s own failure instead of blaming the session", async () => {
    const { backend, client, onUnauthorized } = setup();
    backend.on("GET", "/api/ping", (call) =>
      bearer(call) === "Bearer fresh" ? Promise.reject(new TypeError("Load failed")) : json({ detail: "Token expired" }, 401),
    );
    backend.on("GET", "/api/broken", (call) =>
      bearer(call) === "Bearer fresh" ? new Response("Internal Server Error", { status: 500 }) : json({ detail: "x" }, 401),
    );

    await expect(client.request({ path: "/api/ping", schema: pong })).rejects.toMatchObject({ kind: "network" });
    await expect(client.request({ path: "/api/broken", schema: pong })).rejects.toMatchObject({ kind: "server", status: 500 });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("does not refresh or report for a public read the server refused", async () => {
    const { backend, client, getToken, onUnauthorized } = setup();
    backend.on("GET", "/api/ping", () => json({ detail: "Not authenticated" }, 401));
    await expect(client.request({ path: "/api/ping", schema: pong, auth: "none" })).rejects.toMatchObject({ kind: "unauthorized" });
    expect(getToken).not.toHaveBeenCalled();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});

describe("4. error bodies (G-11)", () => {
  const respond = async (response: Response) => {
    const { backend, client } = setup();
    backend.on("GET", "/api/thing", () => response);
    return client.request({ path: "/api/thing", schema: pong }).catch((error: unknown) => error);
  };

  it("reads a string detail", async () => {
    const error = await respond(json({ detail: "Course 'FAKE 999' not found" }, 404));
    expect(error).toMatchObject({ kind: "not_found", status: 404, serverMessage: "Course 'FAKE 999' not found" });
    expect(userMessage(error)).toBe("Course 'FAKE 999' not found");
  });

  it("reads an object detail and keeps its code", async () => {
    const { body } = errorResponses["429-thread-locked"];
    const error = await respond(json(body, 429));
    expect(error).toMatchObject({ kind: "quota", code: "thread_locked", serverMessage: body.detail.message });
    expect(userMessage(error)).toBe(body.detail.message);
  });

  it("reads a validation list into fields", async () => {
    const error = await respond(json(errorResponses["422-validation"].body, 422));
    expect(error).toMatchObject({ kind: "validation", fields: { message: "Field required" } });
    expect(userMessage(error)).toBe("That didn’t look right. Please check it and try again.");
  });

  it.each([
    ["a plain-text 500", new Response("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } }), "server"],
    ["an HTML 502 from a proxy", new Response("<!doctype html><title>502</title>", { status: 502 }), "server"],
    ["an HTML 404 from the host", new Response("<html><body>The page could not be found</body></html>", { status: 404 }), "not_found"],
    ["an empty 503", new Response(null, { status: 503 }), "server"],
  ])("reads %s without throwing, and shows none of it", async (_name, response, kind) => {
    const error = await respond(response);
    expect(error).toMatchObject({ kind, serverMessage: undefined });
    expect(userMessage(error)).not.toMatch(/<|Internal Server Error|could not be found/);
  });

  it("treats a 429 that says when to come back as a rate limit, in seconds or as an HTTP date", async () => {
    // Only the clock is faked, and it stands still, so the date's wait is exact however slow the run.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 19, 12, 0, 0));
    const inSeconds = await respond(json({ detail: "Rate limit exceeded." }, 429, { "Retry-After": "7" }));
    const asDate = await respond(json({ detail: "Rate limit exceeded." }, 429, { "Retry-After": new Date(Date.now() + 5_000).toUTCString() }));

    expect(inSeconds).toMatchObject({ kind: "rate_limited", retryAfterMs: 7_000 });
    expect(asDate).toMatchObject({ kind: "rate_limited", retryAfterMs: 5_000 });
    expect(userMessage(inSeconds)).toBe("Too many requests. Please wait a moment and try again.");
  });

  it("does not retry inside the client", async () => {
    const { backend, client } = setup();
    backend.on("GET", "/api/thing", () => new Response("Internal Server Error", { status: 500 }));
    await client.request({ path: "/api/thing", schema: pong }).catch(() => undefined);
    expect(backend.calls).toHaveLength(1);
  });
});

describe("5. success bodies", () => {
  it("strips keys the schema does not know", async () => {
    const { backend, client } = setup();
    backend.on("GET", "/api/ping", () => json({ pong: true, added_later: "x" }));
    await expect(client.request({ path: "/api/ping", schema: pong })).resolves.toEqual({ pong: true });
  });

  it("turns a body that does not match into a contract error, logged with the paths only", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { backend, client } = setup();
    backend.on("GET", "/api/ping", () => json({ pong: "yes, my secret" }));

    const error = await client.request({ path: "/api/ping", schema: pong }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ kind: "contract", status: 200 });
    expect(userMessage(error)).toBe("Something went wrong. Please try again.");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("GET /api/ping"), ["pong: invalid_type"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
  });

  it("turns an HTML page served with 200 into a contract error that says no JSON came", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { backend, client } = setup();
    backend.on("GET", "/api/ping", () => new Response("<!doctype html><div id=root></div>", { status: 200 }));
    const error = await client.request({ path: "/api/ping", schema: pong }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: "contract", status: 200 });
    expect(error instanceof ApiError && error.cause instanceof NoJsonBody).toBe(true);
  });

  it("says no JSON came for an empty body its schema does not allow", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { backend, client } = setup();
    backend.on("POST", "/api/ping", () => new Response(null, { status: 200 }));
    const error = await client.request({ method: "POST", path: "/api/ping", schema: pong }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: "contract", status: 200 });
    expect(error instanceof ApiError && error.cause instanceof NoJsonBody).toBe(true);
    expect(log).toHaveBeenCalledWith("POST /api/ping answered with an empty body.");
  });

  it("passes an empty body to the schema as undefined", async () => {
    const { backend, client } = setup();
    backend.on("DELETE", "/api/thing", () => new Response(null, { status: 204 }));
    await expect(client.request({ method: "DELETE", path: "/api/thing", schema: z.undefined() })).resolves.toBeUndefined();
  });
});

describe("6. requests", () => {
  it("encodes query values, leaves out empty ones and sends JSON bodies with their content type", async () => {
    const { backend, client } = setup();
    backend.on("POST", "/api/things", () => json({ pong: true }));

    await client.request({
      method: "POST",
      path: "/api/things",
      query: { q: "machine learning & AI", term: "1271", offset: 0, offered_term: true, breadth: undefined, min: null },
      body: { name: "Plan A" },
      schema: pong,
    });

    const [call] = backend.calls;
    expect(call?.url.search).toBe("?q=machine+learning+%26+AI&term=1271&offset=0&offered_term=true");
    expect(call?.headers.get("Content-Type")).toBe("application/json");
    expect(call?.headers.get("Accept")).toBe("application/json");
    expect(call?.body).toEqual({ name: "Plan A" });
  });

  it("sends an upload’s FormData as it is, through the same token and retry path", async () => {
    const { backend, client } = setup();
    backend.on("POST", "/api/chat/upload", (call) =>
      bearer(call) === "Bearer fresh" ? json({ pong: true }) : json({ detail: "Token expired" }, 401),
    );
    const form = new FormData();
    form.append("file", new File(["%PDF"], "plan.pdf", { type: "application/pdf" }));

    await client.request({ method: "POST", path: "/api/chat/upload", body: form, schema: pong, timeout: "upload" });

    expect(backend.calls.map((call) => call.body)).toEqual([form, form]);
    expect(backend.calls[1]?.headers.get("Content-Type")).toBeNull();
  });
});
