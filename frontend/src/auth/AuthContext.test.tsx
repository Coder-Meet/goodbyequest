import { act, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getStoreUser } from "@/stores/createUserStore";
import { AuthContextProvider, useSession } from "./AuthContext";
import { EmailCodeFlowProvider, useEmailCodeFlow } from "./EmailCodeFlowContext";
import type { EmailCodeFlow } from "./flow";
import { ALICE, createFakeAuth } from "./testing/fakeAuth";
import type { AuthContextValue } from "./types";

const signedOut: AuthContextValue = {
  status: "signedOut",
  user: null,
  getToken: () => Promise.resolve(null),
  signOut: () => Promise.resolve(),
};

describe("AuthContextProvider", () => {
  it("publishes the session to useSession", () => {
    const { result } = renderHook(() => useSession(), {
      wrapper: ({ children }) => <AuthContextProvider value={signedOut}>{children}</AuthContextProvider>,
    });
    expect(result.current).toBe(signedOut);
  });

  it("refuses to be read outside a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useSession())).toThrow("useSession() needs an auth provider above it in the tree.");
  });

  it("loads the stores for whoever is signed in, and for nobody after sign-out", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    render(
      <auth.Provider>
        <p>app</p>
      </auth.Provider>,
    );
    expect(getStoreUser()).toBe(ALICE.id);

    await act(() => auth.signOut());
    expect(screen.getByText("app")).toBeVisible();
    expect(getStoreUser()).toBeNull();
  });

  it("deletes the old app’s shared chat blob when the app starts, even if nobody ever signs in (G-17, BUG-05)", () => {
    window.localStorage.setItem(
      "coursematch-chat-storage",
      JSON.stringify({ state: { chatMessages: [{ role: "user", content: "someone’s question" }] }, version: 0 }),
    );
    window.localStorage.setItem("coursematch-tour-seen", "true");

    render(
      <AuthContextProvider value={signedOut}>
        <p>landing</p>
      </AuthContextProvider>,
    );

    expect(window.localStorage.getItem("coursematch-chat-storage")).toBeNull();
    // Only the chat blob: the other old keys wait for the stores that import them.
    expect(window.localStorage.getItem("coursematch-tour-seen")).toBe("true");
  });
});

describe("EmailCodeFlowProvider", () => {
  const flow: EmailCodeFlow = {
    ready: true,
    start: () => Promise.resolve({ mode: "signin" }),
    resend: () => Promise.resolve(),
    verify: () => Promise.resolve({ status: "complete" }),
  };

  it("publishes the flow to useEmailCodeFlow", () => {
    const { result } = renderHook(() => useEmailCodeFlow(), {
      wrapper: ({ children }) => <EmailCodeFlowProvider value={flow}>{children}</EmailCodeFlowProvider>,
    });
    expect(result.current).toBe(flow);
  });

  it("refuses to be read without one", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useEmailCodeFlow())).toThrow(
      "useEmailCodeFlow() needs an auth provider that publishes an EmailCodeFlow.",
    );
  });
});
