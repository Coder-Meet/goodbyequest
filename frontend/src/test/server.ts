import { http, HttpResponse, isCommonAssetRequest } from "msw";
import { setupServer } from "msw/node";
import { expect } from "vitest";
import { createDemoBackend } from "@/demo/backend";
import { createUnhandledRequestLog } from "./unhandledRequests";

/**
 * The demo backend every test talks to, the same one demo builds run in the browser. setup.ts
 * resets its data and scenario after each test; `renderWithProviders({ scenario })` picks one.
 */
export const demoBackend = createDemoBackend();

/** Requests no handler answered, and handlers that threw; setup.ts fails the test that made one. */
export const unhandledRequests = createUnhandledRequestLog(() => expect.getState().currentTestName);

/**
 * MSW's "error" strategy refuses an unmatched request without sending it, except one whose URL
 * looks like a static file (`.json`, `.png`, …), which it sends to the network. This handler,
 * after every route, keeps those in the process too: it records the request and fails its fetch.
 */
const staticLookingRequest = http.all(
  ({ request }) => isCommonAssetRequest(request),
  ({ request }) => {
    unhandledRequests.onRequestUnhandled({ request });
    return HttpResponse.error();
  },
);

/**
 * The mock network for Vitest. A request no handler answers fails the test (see
 * `unhandledRequests`). A test that needs a special response adds it with `server.use(...)`;
 * setup.ts removes it again after the test.
 */
export const server = setupServer(...demoBackend.handlers, staticLookingRequest);
