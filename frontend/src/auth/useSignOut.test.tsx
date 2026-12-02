import { act, screen, waitFor } from "@testing-library/react";
import type { RouteObject } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { notify } from "@/lib/notify";
import { createUserStore, getStoreUser } from "@/stores/createUserStore";
import { RequireAuth } from "./RequireAuth";
import { ALICE, createFakeAuth, renderWithFakeAuth } from "./testing/fakeAuth";
import { SIGN_OUT_FAILED_MESSAGE } from "./useEndSession";
import { useSignOut } from "./useSignOut";

const draftStore = createUserStore("sign-out-draft", {
  version: 1,
  schema: z.object({ text: z.string() }),
  initialState: { text: "" },
});
const CACHED_KEY = ["schedules", "list", "1271"];

/** A promise the test settles by hand, to hold the sign-out in flight. */
function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

function SettingsPage() {
  const { signOut, isPending } = useSignOut();
  const draft = draftStore((state) => state.text);
  return (
    <main>
      <h1>Settings</h1>
      <p>Draft: {draft}</p>
      <button type="button" disabled={isPending} onClick={signOut}>
        Sign Out
      </button>
      {/* Two calls in one tick, faster than any re-render: the hook itself must ignore the second. */}
      <button
        type="button"
        onClick={() => {
          signOut();
          signOut();
        }}
      >
        Sign out twice
      </button>
    </main>
  );
}

const routes: RouteObject[] = [
  { path: "/", element: <h1>Landing</h1> },
  { path: "/auth", element: <h1>Sign in</h1> },
  {
    path: "/app/*",
    element: (
      <RequireAuth>
        <SettingsPage />
      </RequireAuth>
    ),
  },
];

async function setup() {
  const auth = createFakeAuth({ status: "signedIn", user: ALICE });
  const rendered = renderWithFakeAuth({ auth, routes, initialEntry: "/app/settings" });
  await screen.findByRole("heading", { name: "Settings" });
  rendered.queryClient.setQueryData(CACHED_KEY, ["Alice’s schedules"]);
  draftStore.setState({ text: "Alice’s draft" });
  await screen.findByText("Draft: Alice’s draft");
  return { auth, ...rendered };
}

describe("useSignOut", () => {
  it("ends the session once, forgets the user’s data and lands on the home page (SH-10)", async () => {
    const { auth, user, router, queryClient, visited } = await setup();
    expect(window.localStorage.getItem("gq:user_alice:sign-out-draft")).not.toBeNull();
    // Saved in an earlier visit by a page this visit never opened, so its store never loaded.
    window.localStorage.setItem("gq:user_alice:schedule-ui", JSON.stringify({ version: 1, state: { last: 412 } }));

    await user.click(screen.getByRole("button", { name: "Sign Out" }));

    expect(await screen.findByRole("heading", { name: "Landing" })).toBeVisible();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.historyAction).toBe("REPLACE");
    // No detour through /auth, and so no "return to settings" left for the next person (BUG-05).
    expect(visited).toEqual(["/app/settings", "/"]);
    expect(queryClient.getQueryData(CACHED_KEY)).toBeUndefined();
    expect(draftStore.getState()).toEqual({ text: "" });
    expect(window.localStorage.getItem("gq:user_alice:sign-out-draft")).toBeNull();
    expect(window.localStorage.getItem("gq:user_alice:schedule-ui")).toBeNull();
    expect(getStoreUser()).toBeNull();
  });

  it("is pending while the session ends, ignores further calls and clears nothing early (SH-11)", async () => {
    const { auth, user, queryClient, url } = await setup();
    const pending = deferred();
    auth.signOut.mockImplementationOnce(() => pending.promise.then(auth.endSession));

    await user.click(screen.getByRole("button", { name: "Sign out twice" }));
    await user.click(screen.getByRole("button", { name: "Sign out twice" }));

    expect(screen.getByRole("button", { name: "Sign Out" })).toBeDisabled();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(CACHED_KEY)).toEqual(["Alice’s schedules"]);
    expect(screen.getByText("Draft: Alice’s draft")).toBeVisible();
    expect(url()).toBe("/app/settings");

    pending.resolve();
    expect(await screen.findByRole("heading", { name: "Landing" })).toBeVisible();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["rejects", () => Promise.reject(new Error("ClerkAPIResponseError: network"))],
    [
      "throws",
      () => {
        throw new Error("Clerk is not loaded");
      },
    ],
  ])(
    "tells the user, clears nothing, keeps them signed in and can be tried again when signing out %s (SH-11, BUG-61)",
    async (_name, failure: () => Promise<void>) => {
      const notifyError = vi.spyOn(notify, "error").mockImplementation(() => undefined);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { auth, user, queryClient, url } = await setup();
      auth.signOut.mockImplementationOnce(failure);

      await user.click(screen.getByRole("button", { name: "Sign Out" }));

      await waitFor(() => expect(notifyError).toHaveBeenCalledWith(SIGN_OUT_FAILED_MESSAGE));
      expect(consoleError).toHaveBeenCalledWith("Sign-out failed", expect.any(Error));
      await waitFor(() => expect(screen.getByRole("button", { name: "Sign Out" })).toBeEnabled());
      expect(url()).toBe("/app/settings");
      expect(screen.getByText("Draft: Alice’s draft")).toBeVisible();
      expect(queryClient.getQueryData(CACHED_KEY)).toEqual(["Alice’s schedules"]);
      expect(getStoreUser()).toBe(ALICE.id);

      await user.click(screen.getByRole("button", { name: "Sign Out" }));
      expect(await screen.findByRole("heading", { name: "Landing" })).toBeVisible();
      expect(auth.signOut).toHaveBeenCalledTimes(2);
    },
  );

  it("still goes to /auth with the current page when the session ends later, after a failed sign-out (SH-11, SH-01)", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { auth, user, url } = await setup();
    auth.signOut.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    await user.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign Out" })).toBeEnabled());

    // Another tab signs out, or Clerk notices the session expired: no sign-out of ours is running.
    act(() => auth.endSession());

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(url()).toBe("/auth?redirect=%2Fapp%2Fsettings");
  });
});
