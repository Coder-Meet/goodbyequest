import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { notify } from "@/lib/notify";
import { renderWithProviders } from "@/test/render";

// The whole app as main.tsx mounts it (route table, providers, demo auth and its email-code flow):
// codes 424242 (works), 000000 (wrong) and 999999 (expired); addresses starting with "new" sign up.

const HEADING = "Sign in with your UW email.";

type App = ReturnType<typeof renderWithProviders>;

async function signIn({ user }: App, email: string, code: string) {
  await user.type(await screen.findByLabelText("UW email"), email);
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.type(await screen.findByLabelText("6-digit code"), `${code}{Enter}`);
}

describe("the sign-in page in the app", () => {
  it.each(["/auth", "/sign-in", "/sign-in/factor-one", "/sign-up/verify-email-address"])("shows the same form at %s (AU-01)", async (path) => {
    const { router } = renderWithProviders({ route: path, auth: "signedOut" });
    expect(await screen.findByRole("heading", { level: 1, name: HEADING })).toBeVisible();
    expect(screen.getByRole("form", { name: "Sign in" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/auth");
  });

  it("goes straight to the remembered destination when already signed in, replacing the entry (AU-02)", async () => {
    const { router } = renderWithProviders({ route: "/sign-in/factor-one?redirect=%2Fapp%2Fwatchlist", auth: "signedIn" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/watchlist"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.queryByRole("heading", { name: HEADING })).not.toBeInTheDocument();
  });

  it("titles the tab 'Sign in' (G-04)", async () => {
    renderWithProviders({ route: "/auth", auth: "signedOut" });
    await waitFor(() => expect(document.title).toBe("Sign in · GoodbyeQuest"));
  });
});

/** The chat, or the conversation it opens in place of /app/chat (CH-02). */
const CHAT_PAGE = /^\/app\/chat(\/\d+)?$/;

describe("signing in with the demo flow", () => {
  it("signs in with 424242, says welcome back and opens the chat, replacing the sign-in entry (AU-14)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const app = renderWithProviders({ route: "/auth", auth: "signedOut" });
    await signIn(app, "demo.student@uwaterloo.ca", "424242");

    await waitFor(() => expect(app.router.state.location.pathname).toMatch(CHAT_PAGE));
    expect(app.router.state.historyAction).toBe("REPLACE");
    expect(success).toHaveBeenCalledExactlyOnceWith("Welcome back.");
  });

  it("creates the account for an address starting with 'new', without asking anything more (AU-10, AU-14, AU-15)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const app = renderWithProviders({ route: "/auth", auth: "signedOut" });
    await app.user.type(await screen.findByLabelText("UW email"), "new.student@uwaterloo.ca");
    await app.user.click(screen.getByRole("button", { name: "Continue" }));
    await app.user.type(await screen.findByLabelText("6-digit code"), "424242");
    await app.user.click(screen.getByRole("button", { name: "Verify & create account" }));

    await waitFor(() => expect(app.router.state.location.pathname).toMatch(CHAT_PAGE));
    expect(success).toHaveBeenCalledExactlyOnceWith("Account created. You’re signed in.");
  });

  it.each([
    ["000000", "wrong"],
    ["999999", "expired"],
  ])("keeps the student on the code step for %s (%s), with the reason announced (AU-18)", async (code) => {
    const app = renderWithProviders({ route: "/auth", auth: "signedOut" });
    await signIn(app, "demo.student@uwaterloo.ca", code);

    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("6-digit code")).toHaveAttribute("aria-invalid", "true");
    expect(app.router.state.location.pathname).toBe("/auth");
  });

  it("brings a signed-out visit to /app/courses/CS%20341 back to that exact page after signing in (AU-27)", async () => {
    vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const app = renderWithProviders({ route: "/app/courses/CS%20341", auth: "signedOut" });
    await waitFor(() => expect(app.router.state.location).toMatchObject({ pathname: "/auth", search: "?redirect=%2Fapp%2Fcourses%2FCS%2520341" }));

    await signIn(app, "demo.student@uwaterloo.ca", "424242");
    await waitFor(() => expect(app.router.state.location.pathname).toBe("/app/courses/CS%20341"));
  });

  it("goes to the chat instead when the destination is not a page under /app/ (AU-27)", async () => {
    vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const app = renderWithProviders({ route: "/auth?redirect=%2F%2Fevil.example%2Fapp%2Fchat", auth: "signedOut" });
    await signIn(app, "demo.student@uwaterloo.ca", "424242");
    await waitFor(() => expect(app.router.state.location.pathname).toMatch(CHAT_PAGE));
  });
});
