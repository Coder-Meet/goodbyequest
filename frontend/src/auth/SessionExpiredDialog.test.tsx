import { act, screen, waitFor } from "@testing-library/react";
import type { RouteObject } from "react-router-dom";
import { describe, expect, it, type Mock, vi } from "vitest";
import { z } from "zod";
import { notify } from "@/lib/notify";
import { createUserStore } from "@/stores/createUserStore";
import { reloadPage } from "./reloadPage";
import { RequireAuth } from "./RequireAuth";
import { SessionExpiredDialog } from "./SessionExpiredDialog";
import type * as SessionExpiry from "./sessionExpiry";
import { reportSessionExpired } from "./sessionExpiry";
import { ALICE, createFakeAuth, renderWithFakeAuth } from "./testing/fakeAuth";
import { SIGN_OUT_FAILED_MESSAGE } from "./useEndSession";

vi.mock("./reloadPage", () => ({ reloadPage: vi.fn() }));

/** The unsubscribe function handed out for each subscription, so a test can see it called. */
const unsubscribes = vi.hoisted((): Mock<() => void>[] => []);
vi.mock("./sessionExpiry", async (importOriginal) => {
  const actual = await importOriginal<typeof SessionExpiry>();
  return {
    ...actual,
    onSessionExpired: (listener: () => void) => {
      const unsubscribe = vi.fn(actual.onSessionExpired(listener));
      unsubscribes.push(unsubscribe);
      return unsubscribe;
    },
  };
});

const draftStore = createUserStore("expiry-draft", {
  version: 1,
  schema: z.object({ text: z.string() }),
  initialState: { text: "" },
});
const CACHED_KEY = ["watchlist", "1271"];

const routes: RouteObject[] = [
  { path: "/auth", element: <h1>Sign in</h1> },
  {
    path: "/app/*",
    element: (
      <RequireAuth>
        <h1>Course page</h1>
        <SessionExpiredDialog />
      </RequireAuth>
    ),
  },
];

async function setup(initialEntry = "/app/courses/CS%20341?tab=sections") {
  const auth = createFakeAuth({ status: "signedIn", user: ALICE });
  const rendered = renderWithFakeAuth({ auth, routes, initialEntry });
  await screen.findByRole("heading", { name: "Course page" });
  rendered.queryClient.setQueryData(CACHED_KEY, ["Alice’s watchlist"]);
  act(() => draftStore.setState({ text: "Alice’s draft" }));
  return { auth, ...rendered };
}

describe("SessionExpiredDialog (G-09)", () => {
  it("stays closed until a request reports the session expired", async () => {
    await setup();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows one dialog however many requests fail", async () => {
    await setup();

    act(() => {
      for (let request = 0; request < 10; request += 1) reportSessionExpired();
    });

    expect(await screen.findByRole("alertdialog", { name: "Your session expired." })).toBeVisible();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription("Sign in again to keep going. You’ll come back to this page.");
    expect(screen.getByText("This happens after a long time away. Nothing in your schedules was lost.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("button", { name: "Reload page" })).not.toBeInTheDocument();
  });

  it("cannot be dismissed with Escape", async () => {
    const { user } = await setup();
    act(() => reportSessionExpired());
    await screen.findByRole("alertdialog");

    await user.keyboard("{Escape}");

    expect(screen.getByRole("alertdialog")).toBeVisible();
  });

  it("signs out and goes to /auth with the same page as the destination, keeping the student’s drafts", async () => {
    const { auth, user, router, queryClient, url } = await setup();
    act(() => reportSessionExpired());

    await user.click(await screen.findByRole("button", { name: "Sign in again" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(url()).toBe("/auth?redirect=%2Fapp%2Fcourses%2FCS%2520341%3Ftab%3Dsections");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(queryClient.getQueryData(CACHED_KEY)).toBeUndefined();
    // The same person is expected back; their saved draft is keyed by their own user id.
    expect(JSON.parse(window.localStorage.getItem("gq:user_alice:expiry-draft") ?? "null")).toEqual({
      version: 1,
      state: { text: "Alice’s draft" },
    });
  });

  it("stays open with an error toast when signing out fails, and works on a second try", async () => {
    const notifyError = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { auth, user, url } = await setup();
    auth.signOut.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    act(() => reportSessionExpired());

    await user.click(await screen.findByRole("button", { name: "Sign in again" }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(SIGN_OUT_FAILED_MESSAGE));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in again" })).toBeEnabled());
    expect(screen.getByRole("alertdialog")).toBeVisible();
    expect(url()).toBe("/app/courses/CS%20341?tab=sections");

    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  it("offers a reload once signing out has failed, since there is no other way out", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { auth, user } = await setup();
    auth.signOut.mockImplementation(() => Promise.reject(new Error("Clerk is unreachable")));
    act(() => reportSessionExpired());

    await user.click(await screen.findByRole("button", { name: "Sign in again" }));
    await user.click(await screen.findByRole("button", { name: "Reload page" }));

    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
      "Sign in again to keep going. You’ll come back to this page. If that keeps failing, reload the page.",
    );
  });

  it("hides the reload again while the next attempt runs", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { auth, user } = await setup();
    auth.signOut
      .mockImplementationOnce(() => Promise.reject(new Error("offline")))
      .mockImplementationOnce(() => new Promise<void>(() => undefined));
    act(() => reportSessionExpired());
    await user.click(await screen.findByRole("button", { name: "Sign in again" }));
    await screen.findByRole("button", { name: "Reload page" });

    await user.click(screen.getByRole("button", { name: "Sign in again" }));

    expect(screen.queryByRole("button", { name: "Reload page" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeDisabled();
  });

  it("still goes to /auth with this page when the session ends later, after signing out failed", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { auth, user, url } = await setup();
    auth.signOut.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    act(() => reportSessionExpired());
    await user.click(await screen.findByRole("button", { name: "Sign in again" }));
    await screen.findByRole("button", { name: "Reload page" });

    // Clerk notices on its own that the session is gone (or another tab signs out).
    act(() => auth.endSession());

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(url()).toBe("/auth?redirect=%2Fapp%2Fcourses%2FCS%2520341%3Ftab%3Dsections");
  });

  it("stops listening for expiry reports once unmounted", async () => {
    unsubscribes.length = 0;
    const { unmount } = await setup();
    expect(unsubscribes).toHaveLength(1);
    expect(unsubscribes[0]).not.toHaveBeenCalled();

    unmount();

    expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
  });

  it("is disabled while signing out", async () => {
    const { auth, user } = await setup();
    auth.signOut.mockImplementationOnce(() => new Promise<void>(() => undefined));
    act(() => reportSessionExpired());

    await user.click(await screen.findByRole("button", { name: "Sign in again" }));

    expect(screen.getByRole("button", { name: "Sign in again" })).toBeDisabled();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("ignores reports made while nobody was signed in, even after the next sign-in", async () => {
    const auth = createFakeAuth({ status: "signedOut", user: null });
    const { router } = renderWithFakeAuth({ auth, routes, initialEntry: "/app/chat" });
    await screen.findByRole("heading", { name: "Sign in" });

    act(() => reportSessionExpired());
    act(() => auth.signInAs(ALICE));
    await act(() => router.navigate("/app/chat"));

    expect(await screen.findByRole("heading", { name: "Course page" })).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("never opens while signed out, wherever it is mounted", () => {
    const auth = createFakeAuth({ status: "signedOut", user: null });
    renderWithFakeAuth({
      auth,
      routes: [{ path: "/outside", element: <SessionExpiredDialog /> }],
      initialEntry: "/outside",
    });

    act(() => reportSessionExpired());

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
