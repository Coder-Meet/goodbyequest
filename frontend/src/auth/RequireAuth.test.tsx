import { useQueryClient } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react";
import { useState } from "react";
import type { RouteObject } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createQueryClient } from "@/api/queryClient";
import { createUserStore, getStoreUser } from "@/stores/createUserStore";
import { useSession } from "./AuthContext";
import { RequireAuth } from "./RequireAuth";
import { ALICE, BOB, createFakeAuth, renderWithFakeAuth } from "./testing/fakeAuth";

const draftStore = createUserStore("require-auth-draft", {
  version: 1,
  schema: z.object({ text: z.string() }),
  initialState: { text: "" },
});
const OWNER_KEY = ["owner"];

interface PageRender {
  user: string | undefined;
  draft: string;
  cached: string | undefined;
  mountedFor: string | undefined;
}
let renders: PageRender[] = [];

/** A guarded page that records what it saw on every render. */
function Page() {
  const { user } = useSession();
  const draft = draftStore((state) => state.text);
  const cached = useQueryClient().getQueryData<string>(OWNER_KEY);
  const [mountedFor] = useState(user?.id);
  renders.push({ user: user?.id, draft, cached, mountedFor });
  return <h1>Page for {user?.email}</h1>;
}

const routes: RouteObject[] = [
  { path: "/auth", element: <h1>Sign in</h1> },
  {
    path: "/app/*",
    element: (
      <RequireAuth>
        <Page />
      </RequireAuth>
    ),
  },
];

beforeEach(() => {
  renders = [];
});

describe("RequireAuth", () => {
  it("shows the full-page loader while the session loads, without redirecting (SH-01)", () => {
    const auth = createFakeAuth({ status: "loading", user: null });
    const { url } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });

    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(url()).toBe("/app/chat");
  });

  it("treats a signed-in session whose user has not arrived as still loading", () => {
    const auth = createFakeAuth({ status: "signedIn", user: null });
    renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    expect(screen.getByRole("status")).toBeVisible();
    expect(renders).toEqual([]);
  });

  it("sends a signed-out visitor to /auth with the exact page as the destination, replacing history (SH-01, AU-27)", async () => {
    const auth = createFakeAuth({ status: "signedOut", user: null });
    const { router } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/courses/CS%20341?tab=sections#lec" });

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(router.state.location).toMatchObject({
      pathname: "/auth",
      search: "?redirect=%2Fapp%2Fcourses%2FCS%2520341%3Ftab%3Dsections%23lec",
    });
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("leaves the destination out for /app itself, which would only lead to the chat anyway", async () => {
    const auth = createFakeAuth({ status: "signedOut", user: null });
    const { url } = renderWithFakeAuth({ auth, routes, initialEntry: "/app" });
    await screen.findByRole("heading", { name: "Sign in" });
    expect(url()).toBe("/auth");
  });

  it("renders the page for a signed-in user, with the stores loaded for that user", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });

    expect(await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" })).toBeVisible();
    expect(getStoreUser()).toBe(ALICE.id);
  });

  it("goes to /auth with the current page when the session ends without a sign-out (G-09)", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    const { url } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/watchlist" });
    await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" });

    act(() => auth.endSession());

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(url()).toBe("/auth?redirect=%2Fapp%2Fwatchlist");
  });

  it("never renders a page for the next account with the previous account’s data (G-15)", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    const { queryClient } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" });
    act(() => {
      queryClient.setQueryData(OWNER_KEY, "Alice’s schedules");
      draftStore.setState({ text: "Alice’s draft" });
    });
    expect(renders.at(-1)).toMatchObject({ draft: "Alice’s draft", cached: "Alice’s schedules" });
    renders = [];

    // Straight from one account to the other, as when Clerk syncs a sign-in from another tab.
    act(() => auth.signInAs(BOB));

    expect(await screen.findByRole("heading", { name: "Page for bob@uwaterloo.ca" })).toBeVisible();
    expect(renders.length).toBeGreaterThan(0);
    for (const render of renders) {
      expect(render).toEqual({ user: BOB.id, draft: "", cached: undefined, mountedFor: BOB.id });
    }
    expect(queryClient.getQueryData(OWNER_KEY)).toBeUndefined();
    expect(getStoreUser()).toBe(BOB.id);
  });

  it("drops the previous account’s cached data when its session ended outside the app’s sign-out (G-15)", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    const { queryClient, router } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" });
    act(() => {
      queryClient.setQueryData(OWNER_KEY, "Alice’s schedules");
    });

    // Signed out from another tab, or expired: useSignOut never ran, so nothing cleared the cache.
    act(() => auth.endSession());
    await screen.findByRole("heading", { name: "Sign in" });
    expect(queryClient.getQueryData(OWNER_KEY)).toBe("Alice’s schedules");
    // Bob signs in on /auth. The stores follow him there, while no guarded page is mounted.
    act(() => auth.signInAs(BOB));
    expect(getStoreUser()).toBe(BOB.id);
    renders = [];

    await act(() => router.navigate("/app/chat"));

    expect(await screen.findByRole("heading", { name: "Page for bob@uwaterloo.ca" })).toBeVisible();
    expect(renders.length).toBeGreaterThan(0);
    for (const render of renders) {
      expect(render).toEqual({ user: BOB.id, draft: "", cached: undefined, mountedFor: BOB.id });
    }
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
  });

  it("keeps the cache when the same user’s session reloads, and renders no page before the stores are back", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    const { queryClient } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" });
    act(() => {
      queryClient.setQueryData(OWNER_KEY, "Alice’s schedules");
      draftStore.setState({ text: "Alice’s draft" });
    });

    // While loading there is no user, so the stores drop back to memory-only initial state.
    act(() => auth.setLoading());
    expect(screen.getByRole("status")).toBeVisible();
    expect(draftStore.getState().text).toBe("");
    renders = [];

    act(() => auth.signInAs(ALICE));

    await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" });
    // The cache still belongs to Alice, so only the stores hold the page back. A render with the
    // initial draft would let a page effect write "" over what Alice saved.
    expect(renders.length).toBeGreaterThan(0);
    for (const render of renders) {
      expect(render).toEqual({ user: ALICE.id, draft: "Alice’s draft", cached: "Alice’s schedules", mountedFor: ALICE.id });
    }
    expect(queryClient.getQueryData(OWNER_KEY)).toBe("Alice’s schedules");
    expect(JSON.parse(window.localStorage.getItem("gq:user_alice:require-auth-draft") ?? "null")).toEqual({
      version: 1,
      state: { text: "Alice’s draft" },
    });
  });

  it("clears data cached before the first user was scoped", async () => {
    const auth = createFakeAuth({ status: "signedIn", user: ALICE });
    const queryClient = createQueryClient();
    queryClient.setQueryData(OWNER_KEY, "left over from an earlier session");

    renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat", queryClient });

    await screen.findByRole("heading", { name: "Page for alice@uwaterloo.ca" });
    expect(renders.every((render) => render.cached === undefined)).toBe(true);
  });
});
