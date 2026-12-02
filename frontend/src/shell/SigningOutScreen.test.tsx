import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { routerFutureFlags } from "@/app/router";
import { routes } from "@/app/routes";
import { SigningOutScreen } from "./SigningOutScreen";

/** A page whose code never arrives, so a navigation to it stays pending. */
const neverLoads = () => new Promise<never>(() => undefined);

/**
 * The screen on a guarded page, as RequireAuth draws it once the session has ended; the home page,
 * sign-in and another /app page are on their way and never arrive.
 */
function renderSigningOut({ slow, onRetry = vi.fn() }: { slow: boolean; onRetry?: () => void }) {
  const router = createMemoryRouter(
    [
      { path: "/app/settings", element: <SigningOutScreen slow={slow} onRetry={onRetry} /> },
      { path: "/", lazy: neverLoads },
      { path: "/auth", lazy: neverLoads },
      { path: "/app/chat", lazy: neverLoads },
    ],
    { initialEntries: ["/app/settings"], future: routerFutureFlags },
  );
  render(<RouterProvider router={router} future={{ v7_startTransition: true }} />);
  /** Starts a navigation that stays pending, as the sign-out's does while the page's code loads. */
  const head = (to: string) => {
    act(() => {
      void router.navigate(to, { replace: true });
    });
  };
  return { head };
}

const wayOut = () => screen.getByRole("link");

describe("SigningOutScreen (SH-10)", () => {
  it("says it is signing out, with nothing to press, for the first 10 seconds", () => {
    const { head } = renderSigningOut({ slow: false });
    head(routes.landing());

    expect(screen.getByRole("status")).toHaveTextContent(/^Signing out…$/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("after 10 seconds offers the home page as a fresh page load, not a reload of the page being left", () => {
    const onRetry = vi.fn();
    const { head } = renderSigningOut({ slow: true, onRetry });
    head(routes.landing());

    expect(screen.getByRole("alert")).toHaveTextContent("Still signing out after 10 seconds. The connection may be slow.");
    // A plain link: the browser loads "/" itself, whatever the app's router is waiting for.
    expect(wayOut()).toHaveAccessibleName("Go to the home page");
    expect(wayOut()).toHaveAttribute("href", "/");
    // Reloading would open the guarded page again, signed out, and send the student to sign in.
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("offers sign-in with the way back to the page when that is where it is going (Sign in again, G-09)", () => {
    const { head } = renderSigningOut({ slow: true });
    head(routes.auth("/app/settings?tab=alerts"));

    expect(wayOut()).toHaveAccessibleName("Go to sign in");
    expect(wayOut()).toHaveAttribute("href", "/auth?redirect=%2Fapp%2Fsettings%3Ftab%3Dalerts");
  });

  it("offers the home page before the navigation has started, and never a guarded page it is heading back to", () => {
    const { head } = renderSigningOut({ slow: true });
    expect(wayOut()).toHaveAttribute("href", "/");

    // A Back press while the screen shows heads into /app, where nobody is signed in.
    head(routes.chat());

    expect(wayOut()).toHaveAccessibleName("Go to the home page");
    expect(wayOut()).toHaveAttribute("href", "/");
  });
});
