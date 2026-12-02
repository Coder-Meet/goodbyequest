import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { AuthContextValue } from "@/auth/types";
import { ApiProvider, useOnUnauthorized } from "./ApiProvider";
import type { ApiClient } from "./client";
import { useApiClient } from "./useApiClient";
import { createFakeBackend, json, TEST_ORIGIN, TEST_USER, testSession } from "./testing";

const pong = z.object({ pong: z.boolean() });

function wrapperFor(session: AuthContextValue, backend = createFakeBackend(), { sameOrigin = false } = {}) {
  const baseUrl = sameOrigin ? undefined : TEST_ORIGIN;
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContextProvider value={session}>
        <ApiProvider baseUrl={baseUrl} fetchImpl={backend.fetchImpl}>
          {children}
        </ApiProvider>
      </AuthContextProvider>
    );
  };
}

describe("ApiProvider", () => {
  it("gives every component of a session the same client, and a new session a new one", () => {
    const session = testSession();
    const { result, rerender } = renderHook(() => [useApiClient(), useApiClient()], { wrapper: wrapperFor(session) });
    const [first, second] = result.current;
    expect(second).toBe(first);
    rerender();
    expect(result.current[0]).toBe(first);

    const other = renderHook(() => useApiClient(), { wrapper: wrapperFor(testSession()) });
    expect(other.result.current).not.toBe(first);
  });

  it("keeps the client when the auth provider hands out a new token getter for the same user, and uses the newest one", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/ping", () => json({ pong: true }));
    let client: ApiClient | undefined;
    function ClientHolder() {
      client = useApiClient();
      return null;
    }
    const screen = (session: AuthContextValue) => (
      <AuthContextProvider value={session}>
        <ApiProvider baseUrl={TEST_ORIGIN} fetchImpl={backend.fetchImpl}>
          <ClientHolder />
        </ApiProvider>
      </AuthContextProvider>
    );
    const { rerender } = render(screen(testSession()));
    const first = client;

    rerender(screen(testSession({ getToken: () => Promise.resolve("token-a2") })));
    expect(client).toBe(first);
    await client?.request({ path: "/api/ping", schema: pong });
    expect(backend.calls.map((call) => call.headers.get("Authorization"))).toEqual(["Bearer token-a2"]);

    rerender(screen(testSession({ user: { ...TEST_USER, id: "user-b" } })));
    expect(client).not.toBe(first);
  });

  it("calls same-origin /api when no base URL is given", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/ping", () => json({ pong: true }));
    const { result } = renderHook(() => useApiClient(), { wrapper: wrapperFor(testSession(), backend, { sameOrigin: true }) });
    await result.current.request({ path: "/api/ping", schema: pong });
    expect(backend.calls[0]?.url.origin).toBe(window.location.origin);
  });

  it("works without a session for its children that need none (the term gate’s own tests)", () => {
    expect(() => render(<ApiProvider>ok</ApiProvider>)).not.toThrow();
  });

  it("says what is missing when a data hook has no provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useApiClient())).toThrow("The data layer needs an ApiProvider above it in the tree.");
  });
});

describe("useOnUnauthorized (G-09)", () => {
  it("tells the listener once when the session is refused, however many requests fail", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/ping", () => json({ detail: "Token expired" }, 401));
    const handler = vi.fn();
    const later = vi.fn();
    const { result, rerender } = renderHook(
      ({ onExpired }: { onExpired: () => void }) => {
        useOnUnauthorized(onExpired);
        return useApiClient();
      },
      { wrapper: wrapperFor(testSession(), backend), initialProps: { onExpired: handler } },
    );
    // The listener follows the latest handler without subscribing again.
    rerender({ onExpired: later });

    await act(() =>
      Promise.all(Array.from({ length: 3 }, () => result.current.request({ path: "/api/ping", schema: pong }).catch(() => undefined))),
    );

    await waitFor(() => expect(later).toHaveBeenCalledTimes(1));
    expect(handler).not.toHaveBeenCalled();
  });

  it("stops listening when the listener unmounts", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/ping", () => json({ detail: "Token expired" }, 401));
    const handler = vi.fn();
    let client: ApiClient | undefined;
    function ClientHolder() {
      client = useApiClient();
      return null;
    }
    function Listener() {
      useOnUnauthorized(handler);
      return null;
    }
    const screen = (listening: boolean) => (
      <>
        {listening ? <Listener /> : null}
        <ClientHolder />
      </>
    );
    const { rerender } = render(screen(true), { wrapper: wrapperFor(testSession(), backend) });
    rerender(screen(false));

    await client?.request({ path: "/api/ping", schema: pong }).catch(() => undefined);
    expect(backend.calls).toHaveLength(2);
    expect(handler).not.toHaveBeenCalled();
  });
});
