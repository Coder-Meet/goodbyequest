import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RequireAuth } from "@/auth/RequireAuth";
import { ALICE, createFakeAuth, renderWithFakeAuth } from "@/auth/testing/fakeAuth";
import { notify } from "@/lib/notify";
import { SessionGroup } from "./SessionGroup";
import { deferred } from "./testing/renderInSession";

function renderSession() {
  const auth = createFakeAuth({ status: "signedIn", user: ALICE });
  const page = renderWithFakeAuth({
    auth,
    initialEntry: "/app/settings",
    routes: [
      { path: "/", element: <h1>Home</h1> },
      { path: "/auth", element: <h1>Sign in</h1> },
      {
        path: "/app/settings",
        element: (
          <RequireAuth>
            <SessionGroup />
          </RequireAuth>
        ),
      },
    ],
  });
  return { auth, ...page };
}

const signOutButton = () => screen.getByRole("button", { name: /Sign(ing)? out/ });

describe("SessionGroup (ST-16, ST-17)", () => {
  it("says it is signing out, cannot be pressed twice meanwhile, and lands on the home page (SH-11)", async () => {
    const hold = deferred();
    const { auth, user, url } = renderSession();
    auth.signOut.mockImplementation(async () => {
      await hold.promise;
      auth.endSession();
    });
    expect(signOutButton()).toHaveAccessibleName("Sign out");

    await user.click(signOutButton());
    expect(signOutButton()).toHaveAccessibleName("Signing out…");
    expect(signOutButton()).toBeDisabled();
    expect(signOutButton()).toHaveAttribute("aria-busy", "true");
    await user.click(signOutButton());
    expect(auth.signOut).toHaveBeenCalledOnce();

    hold.resolve();
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
    expect(url()).toBe("/");
  });

  it("says so and keeps the student signed in, here, when signing out fails; it can be tried again (SH-11)", async () => {
    const error = vi.spyOn(notify, "error");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { auth, user, url } = renderSession();
    auth.signOut.mockRejectedValueOnce(new Error("Clerk is unreachable"));

    await user.click(signOutButton());
    await waitFor(() => expect(error).toHaveBeenCalledWith("Couldn’t sign you out. Please try again."));
    expect(consoleError).toHaveBeenCalled();
    expect(signOutButton()).toHaveAccessibleName("Sign out");
    expect(signOutButton()).toBeEnabled();
    expect(url()).toBe("/app/settings");

    await user.click(signOutButton());
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
    expect(auth.signOut).toHaveBeenCalledTimes(2);
  });
});
