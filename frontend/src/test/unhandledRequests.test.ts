import { describe, expect, it } from "vitest";
import { createUnhandledRequestLog } from "./unhandledRequests";

/** A log whose "running test" the test sets. */
function logFor(firstTest: string) {
  let running = firstTest;
  const log = createUnhandledRequestLog(() => running);
  const runTest = (name: string) => {
    running = name;
  };
  /** A request as MSW reports it: started, then found to have no handler. */
  const refuse = (request: Request) => {
    log.onRequestStart({ request });
    log.onRequestUnhandled({ request });
  };
  return { log, runTest, refuse };
}

describe("createUnhandledRequestLog", () => {
  it("names every request since the last check in one error, then starts over", () => {
    const { log, refuse } = logFor("a test");
    refuse(new Request("http://localhost/api/watchlist/test-notify", { method: "POST" }));
    refuse(new Request("http://localhost/api/alerts/course-opening?term=1271"));
    expect(() => log.assertNone()).toThrow(
      "No mock handler answered these requests:\n  POST http://localhost/api/watchlist/test-notify\n  GET http://localhost/api/alerts/course-opening?term=1271",
    );
    expect(() => log.assertNone()).not.toThrow();
  });

  it("names the test that made a request when a later test’s check finds it", () => {
    const { log, runTest } = logFor("first");
    const request = new Request("http://localhost/api/nothing");
    log.onRequestStart({ request });
    runTest("second");
    log.onRequestUnhandled({ request });
    expect(() => log.assertNone()).toThrow(
      'No mock handler answered this request:\n  GET http://localhost/api/nothing (made by "first", which ended before the request was refused)',
    );
  });

  it("names a request whose handler threw, with the error, apart from the unanswered ones", () => {
    const { log, refuse } = logFor("a test");
    const crashed = new Request("http://localhost/api/watchlist");
    log.onRequestStart({ request: crashed });
    log.onUnhandledException({ request: crashed, error: new TypeError("Cannot read properties of undefined") });
    refuse(new Request("http://localhost/api/nothing"));
    expect(() => log.assertNone()).toThrow(
      "No mock handler answered this request:\n  GET http://localhost/api/nothing\n" +
        "A mock handler threw while answering this request:\n  GET http://localhost/api/watchlist (TypeError: Cannot read properties of undefined)",
    );
    expect(() => log.assertNone()).not.toThrow();
  });

  it("passes when nothing was recorded, and ignores requests that were answered", () => {
    const { log } = logFor("a test");
    log.onRequestStart({ request: new Request("http://localhost/api/terms") });
    expect(() => log.assertNone()).not.toThrow();
  });
});
