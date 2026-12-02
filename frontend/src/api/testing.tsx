/**
 * Test harness for the data layer's own tests: a scripted fake backend behind `ApiProvider`'s
 * `fetchImpl`, and a renderHook wrapper with a session and a query client that never retries.
 * Imported only by tests in src/api.
 */
import type { QueryClient } from "@tanstack/react-query";
import { render, renderHook, type RenderHookResult, type RenderResult } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { AuthContextValue } from "@/auth/types";
import { createTestQueryClient } from "@/test/queryClient";
import { ApiProvider } from "./ApiProvider";

export { createTestQueryClient };

export const TEST_ORIGIN = "http://api.test";

export interface RecordedCall {
  method: string;
  url: URL;
  path: string;
  headers: Headers;
  /** The JSON body, parsed; FormData as sent; undefined when there was none. */
  body: unknown;
  signal: AbortSignal | undefined;
}

type Responder = (call: RecordedCall) => Response | Promise<Response>;

interface Route {
  method: string;
  path: string | RegExp;
  respond: Responder;
}

function readBody(body: BodyInit | null | undefined): unknown {
  if (body === undefined || body === null) return undefined;
  return typeof body === "string" ? JSON.parse(body) : body;
}

/** A JSON response, as the backend sends them. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

/**
 * A backend the test scripts route by route. The newest matching route answers, so a test can
 * override a default. A request with no route fails the test.
 */
export function createFakeBackend() {
  const routes: Route[] = [];
  const calls: RecordedCall[] = [];

  const fetchImpl: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      url,
      path: url.pathname,
      headers: new Headers(init?.headers),
      body: readBody(init?.body),
      signal: init?.signal ?? undefined,
    };
    calls.push(call);
    const route = [...routes].reverse().find(
      (candidate) =>
        candidate.method === call.method &&
        (typeof candidate.path === "string" ? candidate.path === call.path : candidate.path.test(call.path)),
    );
    if (route === undefined) return Promise.reject(new Error(`No fake route for ${call.method} ${call.path}`));
    return Promise.resolve(route.respond(call));
  };

  return {
    fetchImpl,
    calls,
    on(method: string, path: string | RegExp, respond: Responder) {
      routes.push({ method, path, respond });
    },
    callsTo(method: string, path: string | RegExp) {
      return calls.filter((call) => call.method === method && (typeof path === "string" ? call.path === path : path.test(call.path)));
    },
  };
}

export type FakeBackend = ReturnType<typeof createFakeBackend>;

/** A promise the test settles by hand. */
export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** A response that arrives when `answer` settles, or fails like fetch does when the request is aborted. */
export function abortable(call: RecordedCall, answer: Promise<Response>): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    call.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), {
      once: true,
    });
    answer.then(resolve, reject);
  });
}

export const TEST_USER = { id: "user-a", email: "a@uwaterloo.ca", name: "Student A", avatarUrl: null };

export function testSession(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    status: "signedIn",
    user: TEST_USER,
    getToken: () => Promise.resolve("token-a"),
    signOut: () => Promise.resolve(),
    ...overrides,
  };
}

interface DataHookOptions {
  backend: FakeBackend;
  queryClient?: QueryClient;
  session?: AuthContextValue;
}

function dataWrapper({ backend, queryClient, session }: Required<DataHookOptions>) {
  return function DataWrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContextProvider value={session}>
        <ApiProvider queryClient={queryClient} baseUrl={TEST_ORIGIN} fetchImpl={backend.fetchImpl}>
          {children}
        </ApiProvider>
      </AuthContextProvider>
    );
  };
}

/** Renders a data hook with everything it needs, against the fake backend. */
export function renderDataHook<Result, Props>(
  hook: (props: Props) => Result,
  { backend, queryClient = createTestQueryClient(), session = testSession() }: DataHookOptions,
  initialProps?: Props,
): RenderHookResult<Result, Props> & { queryClient: QueryClient } {
  const wrapper = dataWrapper({ backend, queryClient, session });
  return { ...renderHook(hook, { wrapper, initialProps }), queryClient };
}

/** Renders components that use data hooks (for several hooks at once), against the fake backend. */
export function renderWithData(
  ui: ReactElement,
  { backend, queryClient = createTestQueryClient(), session = testSession() }: DataHookOptions,
): RenderResult & { queryClient: QueryClient } {
  return Object.assign(render(ui, { wrapper: dataWrapper({ backend, queryClient, session }) }), { queryClient });
}
