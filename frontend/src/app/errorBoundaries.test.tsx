import { useQuery } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/api/queryClient";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { AuthContextValue } from "@/auth/types";
import { DEMO_TOKEN } from "@/demo/demoSession";
import { App } from "./App";
import { type PageLoaders, pageLoaders } from "./pages";
import { reloadPage } from "./reload";
import { createAppRoutes, routerFutureFlags } from "./router";

vi.mock("./reload", () => ({ reloadPage: vi.fn() }));
vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => null }));

const SESSION: AuthContextValue = {
  status: "signedIn",
  user: { id: "user-a", email: "a@uwaterloo.ca", name: "Ada Lovelace", avatarUrl: null },
  // The demo backend's token, so the shell's own requests (the rail's counts) are answered.
  getToken: () => Promise.resolve(DEMO_TOKEN),
  signOut: () => Promise.resolve(),
};

function AuthProvider({ children }: { children: ReactNode }) {
  return <AuthContextProvider value={SESSION}>{children}</AuthContextProvider>;
}

const RAW_ERROR = "Cannot read properties of undefined (reading 'sections')";
const CHUNK_ERROR = "Failed to fetch dynamically imported module: http://localhost:3000/assets/WatchlistPage-1a2b.js";

function CrashingPage(): never {
  throw new TypeError(RAW_ERROR);
}

/** The real app on an in-memory router, with some pages replaced. */
function renderApp(route: string | { pathname: string; search?: string; state?: unknown }, pages: Partial<PageLoaders>) {
  // React and the router report caught render errors on the console; the tests check our own log.
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const queryClient = createQueryClient();
  const router = createMemoryRouter(createAppRoutes({ ...pageLoaders, ...pages }), {
    initialEntries: [route],
    future: routerFutureFlags,
  });
  render(<App AuthProvider={AuthProvider} router={router} queryClient={queryClient} />);
  return { router, log, user: userEvent.setup() };
}

/** The rail's navigation. The phone tab bar is the other "Main" navigation; CSS shows one of the two. */
const mainNav = () => within(screen.getByRole("complementary", { name: "Sidebar" })).getByRole("navigation", { name: "Main" });
const pageHeading = (name: string) => screen.findByRole("heading", { level: 1, name });
/** The in-shell error panel's title, which names the page that broke. */
const panelHeading = (name: string) => screen.findByRole("heading", { level: 2, name });

describe("a page that crashes, inside the shell (G-19, BUG-07)", () => {
  it("is replaced by an error panel while the navigation stays, and another page opens normally", async () => {
    const { user } = renderApp("/app/watchlist", { watchlist: () => Promise.resolve({ Component: CrashingPage }) });

    expect(await panelHeading("Watchlist didn’t load.")).toBeVisible();
    // The page's head stays, as on any page, with the term beside the page's name.
    const head = screen.getByRole("heading", { level: 1, name: "Watchlist" }).closest("header");
    expect(head).toHaveTextContent(/^Watchlist\s*Winter 2027$/);
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing you saved is affected, and the menu, your schedule and your chats still work.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Go back" })).toBeVisible();
    expect(screen.getByText(`TypeError: ${RAW_ERROR}`)).not.toBeVisible();

    await user.click(within(mainNav()).getByRole("link", { name: /^AI Chat/ }));

    expect(await pageHeading("AI Chat")).toBeVisible();
    expect(screen.queryByText("Watchlist didn’t load.")).not.toBeInTheDocument();
  });

  it("logs the error", async () => {
    const { log } = renderApp("/app/watchlist", { watchlist: () => Promise.resolve({ Component: CrashingPage }) });
    await panelHeading("Watchlist didn’t load.");
    expect(log).toHaveBeenCalledWith("Route error", expect.objectContaining({ message: RAW_ERROR }));
  });

  it("renders the page again on Try again", async () => {
    let crash = true;
    function FlakyPage() {
      if (crash) throw new TypeError(RAW_ERROR);
      return <h1>Watchlist is back</h1>;
    }
    const { user, router } = renderApp(
      { pathname: "/app/watchlist", search: "?unsubscribe=true", state: { from: "email" } },
      { watchlist: () => Promise.resolve({ Component: FlakyPage }) },
    );
    await panelHeading("Watchlist didn’t load.");

    crash = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await pageHeading("Watchlist is back")).toBeVisible();
    // Same URL and the same page state (deviation 9), without a new history entry.
    expect(router.state.location).toMatchObject({ pathname: "/app/watchlist", search: "?unsubscribe=true", state: { from: "email" } });
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("fetches a query that failed into the boundary again on Try again, and shows its data", async () => {
    const fetchWatchlist = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("The watchlist request failed"))
      .mockResolvedValueOnce("CS 135 has an open seat");
    function WatchlistWithQuery() {
      const { data } = useQuery({
        queryKey: ["test", "watchlist"],
        queryFn: fetchWatchlist,
        retry: false,
        throwOnError: true,
      });
      return data === undefined ? <p>Loading the watchlist…</p> : <h1>{data}</h1>;
    }
    const { user } = renderApp("/app/watchlist", { watchlist: () => Promise.resolve({ Component: WatchlistWithQuery }) });
    await panelHeading("Watchlist didn’t load.");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    // Without the reset, the errored query would throw again at once instead of fetching.
    expect(await pageHeading("CS 135 has an open seat")).toBeVisible();
    expect(fetchWatchlist).toHaveBeenCalledTimes(2);
  });

  it("offers Reset saved data, which clears this app’s saved data and reloads", async () => {
    window.localStorage.setItem("gq:user-a:watchlist-ui", "{broken");
    window.localStorage.setItem("gq-theme", "dark");
    const { user } = renderApp("/app/watchlist", { watchlist: () => Promise.resolve({ Component: CrashingPage }) });
    await panelHeading("Watchlist didn’t load.");

    await user.click(screen.getByRole("button", { name: "Reset saved data" }));

    expect(Object.keys(window.localStorage).filter((key) => key.startsWith("gq:"))).toEqual([]);
    expect(window.localStorage.getItem("gq-theme")).toBe("dark");
    // The old app's term, which the app keeps current for a rollback, stays with the other old keys.
    expect(window.localStorage.getItem("coursematch-term")).toBe('{"state":{"selectedTerm":"1271"},"version":0}');
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("goes back to the previous page of the app on Go back", async () => {
    const { user, router } = renderApp("/app/settings", { watchlist: () => Promise.resolve({ Component: CrashingPage }) });
    await pageHeading("Settings");
    await user.click(within(mainNav()).getByRole("link", { name: /^Watchlist/ }));
    await panelHeading("Watchlist didn’t load.");

    await user.click(screen.getByRole("button", { name: "Go back" }));

    expect(await pageHeading("Settings")).toBeVisible();
    expect(router.state.historyAction).toBe("POP");
  });

  it("goes to the chat on Go back when the crashed page was opened straight from a link", async () => {
    const { user, router } = renderApp("/app/watchlist", { watchlist: () => Promise.resolve({ Component: CrashingPage }) });
    await panelHeading("Watchlist didn’t load.");

    await user.click(screen.getByRole("button", { name: "Go back" }));

    expect(await pageHeading("AI Chat")).toBeVisible();
    // The chat then opens the last conversation in place (CH-02).
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9301"));
  });
});

describe("a page whose code cannot be downloaded (SH-14)", () => {
  it("offers Reload inside the shell, and reloads", async () => {
    const { user } = renderApp("/app/watchlist", { watchlist: () => Promise.reject(new TypeError(CHUNK_ERROR)) });

    expect(await panelHeading("Watchlist didn’t load.")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Part of GoodbyeQuest couldn’t be downloaded");
    expect(mainNav()).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset saved data" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("offers Reload on the full screen when it is a page outside the shell", async () => {
    renderApp("/", { landing: () => Promise.reject(new TypeError(CHUNK_ERROR)) });

    expect(await pageHeading("This page broke.")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Reloading fixes it.");
    expect(screen.getByRole("button", { name: "Reload page" })).toBeVisible();
  });
});

describe("a crash outside the shell (G-19)", () => {
  it("shows the full crash screen with Reload page, Go home and Reset saved data", async () => {
    renderApp("/", { landing: () => Promise.resolve({ Component: CrashingPage }) });

    expect(await pageHeading("This page broke.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("button", { name: "Reset saved data" })).toBeVisible();
    expect(screen.getByText(`TypeError: ${RAW_ERROR}`)).not.toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Sidebar" })).not.toBeInTheDocument();
  });
});
