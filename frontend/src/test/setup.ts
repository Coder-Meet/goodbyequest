import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { setDemoSession } from "@/demo/demoSession";
import { DEFAULT_SCENARIO } from "@/demo/scenarios";
import { setStoreUser } from "@/stores/createUserStore";
import { sendFormDataAsBytes } from "./multipart";
import { demoBackend, server, unhandledRequests } from "./server";

// Every page is a lazy chunk, and the first import of one is slow under a loaded test runner: with
// 5 s, coverage on a machine at load 160 gave up on a page still loading (router and tour tests,
// frontend review 2, 2026-12-01). 15 s is the one budget for every wait, under the 30 s test limit
// (vitest.config.ts), so a wait that never ends still fails with its own message. A test that
// expects something never to appear passes its own short timeout.
configure({ asyncUtilTimeout: 15_000 });

// jsdom has no matchMedia; the theme and responsive hooks call it on mount.
vi.stubGlobal(
  "matchMedia",
  (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
);

// jsdom has no ResizeObserver; Radix measures tooltips and popovers with it. Assigned rather than
// stubbed, so a test that calls vi.unstubAllGlobals() does not take it away from later tests.
class NoopResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver ??= NoopResizeObserver;

// A request no handler expects is a bug in the test or the code. MSW's "error" strategy prints it
// and rejects its fetch without sending it (server.ts keeps URLs that look like static files in the
// process too). A handler that throws is a broken mock, not a backend error. The log fails the test
// after it ends (below), even if the code caught the rejection. src/test/setup.test.ts checks this.
beforeAll(() => {
  server.events.on("request:start", unhandledRequests.onRequestStart);
  server.events.on("request:unhandled", unhandledRequests.onRequestUnhandled);
  server.events.on("unhandledException", unhandledRequests.onUnhandledException);
  server.listen({ onUnhandledRequest: "error" });
});
// After MSW has patched fetch, so uploads reach it as bytes Node can read.
let restoreFetch: () => void = () => undefined;
beforeAll(() => {
  restoreFetch = sendFormDataAsBytes();
});

// Taken before any test can install fake timers, which would stop it from firing.
const realSetTimeout = globalThis.setTimeout;
/** One turn of the event loop: long enough for MSW to find no handler for a request already made. */
const nextTurn = () =>
  new Promise<void>((resolve) => {
    realSetTimeout(resolve, 0);
  });

afterEach(async () => {
  cleanup();
  // A request the test started just before it ended is refused now, and fails this test rather
  // than the next one.
  await nextTurn();
  server.resetHandlers();
  // Nothing one test did may reach the next: the backend's data, the fake session, browser
  // storage and the user stores all start over.
  demoBackend.reset(DEFAULT_SCENARIO);
  setDemoSession("signedIn");
  window.localStorage.clear();
  window.sessionStorage.clear();
  setStoreUser(null);
  // Last, so the resets above still run when it throws.
  unhandledRequests.assertNone();
});
afterAll(() => {
  restoreFetch();
  server.close();
  // A request refused after the last test's check fails the file, naming that test.
  unhandledRequests.assertNone();
});
