import { http } from "msw";
import { describe, expect, it, type TestContext, vi } from "vitest";
import { demoSession, sessionStatus, setDemoSession } from "@/demo/demoSession";
import { renderWithProviders } from "./render";
import { demoBackend, server } from "./server";

/*
 * What src/test/setup.ts does after each test. Each `it.fails` test below must be failed by that
 * check: Vitest counts it as passing then, and as failing if the check let it through. The test
 * after it reads why it failed. They depend on running in this order, which Vitest keeps within a file.
 */

let failure: readonly string[] = [];
const keepFailure = ({ task }: TestContext) => {
  failure = task.result?.errors?.map((error) => error.message) ?? [];
};

/** How MSW's "error" strategy rejects the fetch, instead of sending the request. */
const REFUSED = /Cannot bypass a request when using the "error" strategy/;

describe("after each test, setup.ts", () => {
  it.fails("fails a test that made a request no handler answers, even when the code swallowed the rejection", async ({ onTestFinished }) => {
    onTestFinished(keepFailure);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { queryClient } = renderWithProviders();
    const queryKey = ["unhandled"];
    // prefetchQuery never throws: the refusal only shows as the query's error state.
    await queryClient.prefetchQuery({ queryKey, queryFn: async () => (await fetch("/api/not-a-route", { method: "POST" })).status });
    // Refused by MSW, not failed by the network: the request never left the process.
    expect(queryClient.getQueryState(queryKey)?.error?.message).toMatch(REFUSED);
    expect(logged.mock.calls.join("\n")).toContain("intercepted a request without a matching request handler");
    // For the next test to find undone.
    demoBackend.db().account.schedules = [];
    setDemoSession("signedOut");
    window.localStorage.setItem("left-behind", "1");
  });

  it("…with an error naming the request, after undoing what the test changed", () => {
    expect(failure).toEqual([expect.stringMatching(/^No mock handler answered this request:\n {2}POST \S+\/api\/not-a-route$/)]);
    expect(demoBackend.db().account.schedules).not.toEqual([]);
    expect(sessionStatus(demoSession.getState())).toBe("signedIn");
    expect(window.localStorage.getItem("left-behind")).toBeNull();
  });

  it.fails("fails the test that made a request still on its way when the test ended", ({ onTestFinished }) => {
    onTestFinished(keepFailure);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    void fetch("/api/not-a-route", { method: "DELETE" }).catch(() => undefined);
  });

  // This test would fail too if the request above were blamed on it.
  it("…naming that request", () => {
    expect(failure).toEqual([expect.stringMatching(/^No mock handler answered this request:\n {2}DELETE \S+\/api\/not-a-route$/)]);
  });

  it.fails("fails a test whose request looks like a static file, which MSW alone would send to the network", async ({ onTestFinished }) => {
    onTestFinished(keepFailure);
    // Failed inside the process by server.ts, the way a browser reports a network error. Sent to the
    // network instead, Node's fetch would fail with its own message ("fetch failed").
    await expect(fetch("http://127.0.0.1:9/api/schedules/412/export.json")).rejects.toThrow(/^Failed to fetch$/);
  });

  it("…naming that request", () => {
    expect(failure).toEqual([expect.stringMatching(/^No mock handler answered this request:\n {2}GET http:\/\/127\.0\.0\.1:9\/api\/schedules\/412\/export\.json$/)]);
  });

  it.fails("fails a test whose mock handler threw, though MSW answered with a 500", async ({ onTestFinished }) => {
    onTestFinished(keepFailure);
    // MSW prints the error as well.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(
      http.get("*/api/watchlist", () => {
        throw new TypeError("the mock crashed");
      }),
    );
    expect((await fetch("/api/watchlist")).status).toBe(500);
  });

  it("…naming the request and the error", () => {
    expect(failure).toEqual([
      expect.stringMatching(/^A mock handler threw while answering this request:\n {2}GET \S+\/api\/watchlist \(TypeError: the mock crashed\)$/),
    ]);
  });
});
