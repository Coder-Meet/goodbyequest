import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSession } from "@/auth/AuthContext";
import { useEmailCodeFlow } from "@/auth/EmailCodeFlowContext";
import { DemoAuthProvider } from "./DemoAuthProvider";
import { DEMO_CODES } from "./demoEmailCodeFlow";
import { DEMO_TOKEN, DEMO_USER, demoSession, setDemoSession } from "./demoSession";

describe("DemoAuthProvider", () => {
  it("starts as a fixed signed-in student whose token the real backend rejects", async () => {
    const { result } = renderHook(() => useSession(), { wrapper: DemoAuthProvider });
    expect(result.current).toMatchObject({ status: "signedIn", user: DEMO_USER });
    await expect(result.current.getToken()).resolves.toBe(DEMO_TOKEN);
    await expect(result.current.getToken({ forceRefresh: true })).resolves.toBe(DEMO_TOKEN);
  });

  it("signs out: no user and no token afterwards, even through a getter captured before", async () => {
    const { result } = renderHook(() => useSession(), { wrapper: DemoAuthProvider });
    const { getToken } = result.current;

    await act(() => result.current.signOut());

    expect(result.current).toMatchObject({ status: "signedOut", user: null });
    await expect(result.current.getToken()).resolves.toBeNull();
    await expect(getToken()).resolves.toBeNull();
    expect(demoSession.getState().signedIn).toBe(false);
  });

  it("follows a sign-in made through the email-code flow", () => {
    setDemoSession("signedOut");
    const { result } = renderHook(() => useSession(), { wrapper: DemoAuthProvider });
    expect(result.current.status).toBe("signedOut");

    act(() => setDemoSession("signedIn"));
    expect(result.current.status).toBe("signedIn");
  });

  it("publishes the demo email-code flow, whose sign-in the session follows", async () => {
    setDemoSession("signedOut");
    const { result, rerender } = renderHook(() => ({ flow: useEmailCodeFlow(), session: useSession() }), {
      wrapper: DemoAuthProvider,
    });
    const { flow } = result.current;

    await expect(flow.start("new.student@uwaterloo.ca")).resolves.toEqual({ mode: "signup" });
    await act(async () => {
      await expect(flow.verify(DEMO_CODES.valid)).resolves.toEqual({ status: "complete" });
    });

    // Another address signs in as another student, with a token of their own (G-15).
    expect(result.current.session).toMatchObject({ status: "signedIn", user: { id: "demo-user:new.student@uwaterloo.ca", email: "new.student@uwaterloo.ca" } });
    await expect(result.current.session.getToken()).resolves.toBe("demo-token.new.student@uwaterloo.ca");
    rerender();
    expect(result.current.flow).toBe(flow);
  });

  it("signs the demo student back in with their own address, with the demo token", async () => {
    setDemoSession("signedOut");
    const { result } = renderHook(() => ({ flow: useEmailCodeFlow(), session: useSession() }), { wrapper: DemoAuthProvider });
    await result.current.flow.start(" Demo.Student@uwaterloo.ca ");
    await act(async () => {
      await result.current.flow.verify(DEMO_CODES.valid);
    });
    expect(result.current.session).toMatchObject({ status: "signedIn", user: DEMO_USER });
    await expect(result.current.session.getToken()).resolves.toBe("demo-token");
  });

  it("can be held in the loading state, with no user and no token", async () => {
    setDemoSession("loading");
    const { result } = renderHook(() => useSession(), { wrapper: DemoAuthProvider });
    expect(result.current).toMatchObject({ status: "loading", user: null });
    await expect(result.current.getToken()).resolves.toBeNull();
  });
});

describe("useSession", () => {
  it("fails clearly when no auth provider is mounted", () => {
    // React logs the render error it is about to rethrow.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useSession())).toThrow("needs an auth provider");
  });
});
