import { onlineManager, type QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { type ReactNode, useMemo } from "react";
import { createMemoryRouter } from "react-router-dom";
import { useStore } from "zustand";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ApiError } from "@/api/errors";
import {
  resolveSelectedTerm,
  type Term,
  type TermList,
  termsQueryKey,
  useSelectedTerm,
  useSelectTerm,
  useTerms,
} from "@/api/hooks/terms";
import { createQueryClient } from "@/api/queryClient";
import { App } from "@/app/App";
import { FullPageLoader } from "@/app/FullPageLoader";
import { type PageLoaders, pageLoaders } from "@/app/pages";
import { createAppRoutes, routerFutureFlags } from "@/app/router";
import { AuthContextProvider } from "@/auth/AuthContext";
import { reportSessionExpired } from "@/auth/sessionExpiry";
import type { AuthContextValue, AuthUser } from "@/auth/types";
import { PageHeader } from "@/components/common/PageHeader";
import { DemoAuthProvider } from "@/demo/DemoAuthProvider";
import { DEMO_TOKEN, demoSession, sessionStatus, setDemoSession } from "@/demo/demoSession";
import { notify } from "@/lib/notify";
import { setSidebarCollapsed } from "@/stores/uiPrefsStore";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";
import { PageOfflineStrip } from "./PageOfflineStrip";
import { RailChatHistory, useRailShowsChatHistory } from "./RailChatHistory";
import { ICONS_ONLY_WIDTHS, RAIL_HIDDEN_WIDTHS } from "./useRailIconsOnly";

/** The device preference as stored, so a test sees what the next visit would read. */
const storedPrefs = (): unknown => JSON.parse(window.localStorage.getItem("gq:device:ui-prefs") ?? "null");

// The preference store lives for the whole file; every test starts expanded, with two open terms.
// A test that needs other terms replaces the mocks before it renders.
beforeEach(() => {
  setSidebarCollapsed(false);
  installTwoTerms();
});

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => null }));
vi.mock("@/api/hooks/terms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/hooks/terms")>();
  return { ...actual, useTerms: vi.fn(), useSelectedTerm: vi.fn(), useSelectTerm: vi.fn() };
});

// Two open terms, so the term block is always a switcher, whatever the data layer returns.
const WINTER: Term = { code: "1271", label: "Winter 2027", isDefault: true };
const SPRING: Term = { code: "1275", label: "Spring 2027", isDefault: false };
const TERMS: TermList = { terms: [WINTER, SPRING], currentTermCode: WINTER.code };

function useFixedTerms() {
  return useQuery<TermList, ApiError>({ queryKey: termsQueryKey, queryFn: () => Promise.resolve(TERMS), staleTime: Infinity });
}
function useFixedSelectedTerm() {
  return useFixedTerms().data === undefined ? null : WINTER;
}
function useNoOpSelectTerm() {
  return useMutation<Term, ApiError, string>({ mutationFn: () => Promise.resolve(WINTER) });
}

function installTwoTerms() {
  vi.mocked(useTerms).mockImplementation(useFixedTerms);
  vi.mocked(useSelectedTerm).mockImplementation(useFixedSelectedTerm);
  vi.mocked(useSelectTerm).mockImplementation(useNoOpSelectTerm);
}

/** The app with the demo session, which signs out for real. */
function renderDemo(route = "/app/chat") {
  return renderWithProviders({ route });
}

const ADA: AuthUser = { id: "user-a", email: "ada@uwaterloo.ca", name: "Ada Lovelace", avatarUrl: null };

/**
 * The app with a session the test controls (the demo session cannot be slow or fail), and some
 * pages replaced. The token is the demo backend's, so the rail's counts load.
 */
function renderWithSession(session: Partial<AuthContextValue>, route = "/app/chat", pages: Partial<PageLoaders> = {}) {
  const value: AuthContextValue = {
    status: "signedIn",
    user: ADA,
    getToken: () => Promise.resolve(DEMO_TOKEN),
    signOut: () => Promise.resolve(),
    ...session,
  };
  const AuthProvider = ({ children }: { children: ReactNode }) => (
    <AuthContextProvider value={value}>{children}</AuthContextProvider>
  );
  const router = createMemoryRouter(createAppRoutes({ ...pageLoaders, ...pages }), {
    initialEntries: [route],
    future: routerFutureFlags,
  });
  const queryClient: QueryClient = createQueryClient();
  render(<App AuthProvider={AuthProvider} router={router} queryClient={queryClient} />);
  return { router, queryClient, user: userEvent.setup() };
}

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const sidebarToggle = () => screen.findByRole("button", { name: "Sidebar labels" });
const sidebar = () => screen.findByRole("complementary", { name: "Sidebar" });
/** The rail's navigation. The phone tab bar is the other "Main" navigation; CSS shows one of the two. */
const railNav = async () => within(await sidebar()).getByRole("navigation", { name: "Main" });
/** A link in the rail, found inside the rail itself (cheaper than searching the whole page). */
const railLink = (rail: HTMLElement, name: string | RegExp) => within(rail).getByRole("link", { name });
/**
 * A destination's name with its count ("Watchlist, 4/5"). Name computation may put a space before
 * the comma, where the dotted leader sits between the label and the count.
 */
const counted = (label: string, count: string) => new RegExp(`^${label}\\s*, ${count.replace("/", "\\/")}$`);
function tabBar(): HTMLElement {
  const bar = screen.getAllByRole("navigation", { name: "Main" }).find((nav) => nav.closest("aside") === null);
  if (bar === undefined) throw new Error("The phone tab bar is not rendered");
  return bar;
}

/** Makes the window match exactly one media query, as at a width where only it applies. */
function matchOnly(matching: string) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string): MediaQueryList => ({
      matches: query === matching,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  );
}

function deferred<T = void>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

/** The list a demo endpoint returns, as the test's oracle for a count. */
async function demoListLength(path: string): Promise<number> {
  const response = await fetch(new URL(path, window.location.origin), { headers: { Authorization: `Bearer ${DEMO_TOKEN}` } });
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error(`${path} did not answer with a list`);
  return body.length;
}

describe("sidebar (SH-06, SH-07)", () => {
  it("collapses to icons only and expands again; the links keep working while collapsed", async () => {
    const { user } = renderDemo();
    await heading("AI Chat");
    const toggle = await sidebarToggle();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(await railNav()).getByText("Watchlist")).not.toHaveClass("sr-only");
    expect(within(await sidebar()).getByRole("radiogroup", { name: "Theme" })).toBeVisible();

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(await sidebar()).toHaveClass("xl:w-rail-collapsed");
    expect(within(await railNav()).getByText("Watchlist")).toHaveClass("sr-only");
    // The term, the theme and the address make way for the icons.
    expect(within(await sidebar()).queryByRole("radiogroup", { name: "Theme" })).not.toBeInTheDocument();
    await user.click(within(await railNav()).getByRole("link", { name: /^Watchlist/ }));
    expect(await heading("Watchlist")).toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(await railNav()).getByText("Watchlist")).not.toHaveClass("sr-only");
  });

  it("remembers the choice in this browser, for the next visit and the next account", async () => {
    const first = renderDemo();
    await first.user.click(await sidebarToggle());
    expect(storedPrefs()).toEqual({ version: 1, state: { sidebarCollapsed: true } });

    await first.user.click(screen.getByRole("button", { name: "Sign out" }));
    await heading("Goodbye, Quest.");
    first.unmount();
    // Sign-out deletes the account's saved data, not this browser's preferences.
    expect(storedPrefs()).toEqual({ version: 1, state: { sidebarCollapsed: true } });

    renderWithSession({});
    expect(await sidebarToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("shows a collapsed link’s label, and Sign out’s, as a tooltip when it gets keyboard focus", async () => {
    setSidebarCollapsed(true);
    const { user } = renderWithSession({});
    await heading("AI Chat");
    const watchlist = within(await railNav()).getByRole("link", { name: /^Watchlist/ });
    const signOut = screen.getByRole("button", { name: "Sign out" });

    while (document.activeElement !== watchlist) await user.tab();
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Watchlist"));

    while (document.activeElement !== signOut) await user.tab();
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Sign out"));
  });

  it("shows icons only between 768 and 1199px whatever was chosen, with the labels as tooltips, and no toggle there", async () => {
    matchOnly(ICONS_ONLY_WIDTHS);
    const { user } = renderWithSession({});
    await heading("AI Chat");

    const toggle = await sidebarToggle();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // The toggle exists from 1200px up only; below that the width decides.
    expect(toggle).toHaveClass("hidden", "xl:inline-flex");
    expect(within(await railNav()).getByText("Settings")).toHaveClass("sr-only");

    await user.hover(within(await railNav()).getByRole("link", { name: "Settings" }));
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Settings"));
  });

  it("keeps who is signed in, the term and the theme one button away while the rail shows icons only (SH-09)", async () => {
    setSidebarCollapsed(true);
    const { user } = renderWithSession({});
    await heading("AI Chat");
    const rail = await sidebar();
    expect(within(rail).queryByRole("region", { name: "Signed in" })).not.toBeInTheDocument();
    expect(within(rail).queryByRole("button", { name: /^Term/ })).not.toBeInTheDocument();

    const account = within(rail).getByRole("button", { name: "Account, term and sign out" });
    await user.click(account);

    const sheet = await screen.findByRole("dialog", { name: "Account" });
    expect(within(sheet).getByRole("region", { name: "Signed in" })).toHaveTextContent("ada@uwaterloo.ca");
    expect(await within(sheet).findByRole("button", { name: /^Term/ })).toHaveTextContent("Winter 2027");
    expect(within(sheet).getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Sign out" })).toBeVisible();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(account).toHaveFocus();
  });

  it("has no account button in the rail while it shows its labels: the foot holds all of it", async () => {
    renderWithSession({});
    await heading("AI Chat");
    expect(within(await sidebar()).queryByRole("button", { name: "Account, term and sign out" })).not.toBeInTheDocument();
  });

  it("still collapses when the browser refuses to store the choice", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    const { user } = renderWithSession({});
    const toggle = await sidebarToggle();

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

describe("phone navigation (SH-08, BUG-08)", () => {
  it("replaces the rail below 768px with a header and a tab bar, and gives the page the full width", async () => {
    renderWithSession({}, "/app/courses");
    expect(await sidebar()).toHaveClass("max-tablet:hidden");
    expect(tabBar()).toHaveClass("tablet:hidden", "fixed", "bottom-0");
    const header = screen.getByRole("banner");
    expect(header).toHaveClass("tablet:hidden");
    // The page's name, as its route names it, and the term.
    expect(header).toHaveTextContent("Courses");
    await waitFor(() => expect(header).toHaveTextContent("Winter 2027"));
    // The page scrolls clear of the tab bar.
    expect(screen.getByRole("main").className).toContain("max-tablet:pb-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom))]");
  });

  it("lists the five destinations in the tab bar, in order, with the current one marked", async () => {
    renderWithSession({}, "/app/professors/6163");
    await heading("Professor");
    const links = within(tabBar()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Chat", "Schedule", "Courses", "Watchlist", "Settings"]);
    expect(links.filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent)).toEqual(["Courses"]);
  });

  it("navigates from the tab bar", async () => {
    const { user } = renderWithSession({});
    await heading("AI Chat");

    await user.click(within(tabBar()).getByRole("link", { name: "Settings" }));

    expect(await heading("Settings")).toBeVisible();
    expect(within(tabBar()).getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  });

  it("opens the account sheet from the header: who is signed in, the term, the theme and Sign out", async () => {
    const { user } = renderWithSession({});
    await user.click(await screen.findByRole("button", { name: "Account, term and sign out" }));

    const sheet = await screen.findByRole("dialog", { name: "Account" });
    expect(within(sheet).getByRole("region", { name: "Signed in" })).toHaveTextContent("ada@uwaterloo.ca");
    expect(await within(sheet).findByRole("button", { name: /^Term/ })).toHaveTextContent("Winter 2027");
    expect(within(sheet).getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  it("opens the sheet from the keyboard, closes it on Escape and gives focus back to the account button", async () => {
    const { user } = renderWithSession({});
    const accountButton = await screen.findByRole("button", { name: "Account, term and sign out" });
    accountButton.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "Account" })).toBeVisible();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(accountButton).toHaveFocus();
  });

  it("signs out from the account sheet and lands on the home page", async () => {
    const { user, router } = renderDemo("/app/watchlist");
    await user.click(await screen.findByRole("button", { name: "Account, term and sign out" }));

    await user.click(within(await screen.findByRole("dialog", { name: "Account" })).getByRole("button", { name: "Sign out" }));

    expect(await heading("Goodbye, Quest.")).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
    expect(demoSession.getState().signedIn).toBe(false);
  });
});

describe("account (SH-09, SH-10, SH-11)", () => {
  it("shows who is signed in by the account’s address, as the design’s user block prints it", async () => {
    renderWithSession({});
    const account = within(await sidebar()).getByRole("region", { name: "Signed in" });
    expect(within(account).getByText("ada@uwaterloo.ca")).toBeVisible();
    expect(account).not.toHaveTextContent("Ada Lovelace");
  });

  it("names the account by its name when it has no address", async () => {
    renderWithSession({ user: { ...ADA, email: "" } });
    const account = within(await sidebar()).getByRole("region", { name: "Signed in" });
    expect(within(account).getByText("Ada Lovelace")).toBeVisible();
  });

  it("keeps who is signed in readable to screen readers when the sidebar is collapsed", async () => {
    setSidebarCollapsed(true);
    renderWithSession({});
    expect(within(await sidebar()).getByText("Signed in as ada@uwaterloo.ca")).toHaveClass("sr-only");
  });

  it("signs out and lands on the home page; afterwards the app sends to sign-in (SH-10)", async () => {
    const { user, router } = renderDemo("/app/settings");

    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await heading("Goodbye, Quest.")).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
    await router.navigate("/app/chat");
    expect(await heading("Sign in with your UW email.")).toBeVisible();
    expect(router.state.location.pathname).toBe("/auth");
  });

  it.each([
    ["expanded", false],
    ["collapsed to icons", true],
  ])("says it is signing out and cannot be pressed twice meanwhile, with the sidebar %s (SH-11)", async (_, collapsed) => {
    setSidebarCollapsed(collapsed);
    const pending = deferred();
    const signOut = vi.fn(() => pending.promise);
    const { user } = renderWithSession({ signOut });
    expect(await sidebarToggle()).toHaveAttribute("aria-expanded", String(!collapsed));

    await user.click(within(await sidebar()).getByRole("button", { name: "Sign out" }));

    const button = screen.getByRole("button", { name: "Signing out…" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("reports a failed sign-out and leaves the user signed in, on the same page (SH-11)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = vi.spyOn(notify, "error");
    const { user, router } = renderWithSession({ signOut: () => Promise.reject(new Error("network down")) }, "/app/watchlist");

    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(router.state.location.pathname).toBe("/app/watchlist");
    expect(await heading("Watchlist")).toBeVisible();
  });
});

describe("between Sign out and the home page (SH-10)", () => {
  /** The demo session, which signs out for real, with one page's code held back by the test. */
  function renderWithPageOnItsWay(held: "landing" | "auth") {
    const pageCode = deferred<{ Component: () => ReactNode }>();
    setDemoSession("signedIn");
    const router = createMemoryRouter(createAppRoutes({ ...pageLoaders, [held]: () => pageCode.promise }), {
      initialEntries: ["/app/settings"],
      future: routerFutureFlags,
    });
    render(<App AuthProvider={DemoAuthProvider} router={router} queryClient={createQueryClient()} />);
    return { router, pageCode, user: userEvent.setup() };
  }

  it("says it is signing out, not checking the sign-in, and offers no link that would cancel the way home", async () => {
    const { router, pageCode: homeCode, user } = renderWithPageOnItsWay("landing");

    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("Signing out…", { selector: '[role="status"]' })).toBeVisible();
    expect(demoSession.getState().signedIn).toBe(false);
    expect(screen.queryByText(/Checking your sign-in/)).not.toBeInTheDocument();
    // A link into /app here would replace the trip home and leave a guarded page with nobody signed in.
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/settings");

    homeCode.resolve({ Component: () => <h1>Home page</h1> });

    expect(await heading("Home page")).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
  });

  it("still checks the sign-in in the shell’s frame on the next visit to /app", async () => {
    const { router, pageCode: homeCode, user } = renderWithPageOnItsWay("landing");
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    homeCode.resolve({ Component: () => <h1>Home page</h1> });
    await heading("Home page");

    act(() => setDemoSession("loading"));
    await act(() => router.navigate("/app/chat"));

    expect(await screen.findByText("Checking your sign-in…")).toBeVisible();
    expect(screen.queryByText("Signing out…")).not.toBeInTheDocument();
  });

  it("checks the sign-in again, and does not say it is signing out, when the session reloads after a failed sign-out (SH-11)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = vi.spyOn(notify, "error");
    setDemoSession("signedIn");
    // The demo session's state, with a sign-out that fails and leaves it as it was.
    function FailingSignOut({ children }: { children: ReactNode }) {
      const status = useStore(demoSession, sessionStatus);
      const value = useMemo<AuthContextValue>(
        () => ({
          status,
          user: status === "signedIn" ? ADA : null,
          getToken: () => Promise.resolve(DEMO_TOKEN),
          signOut: () => Promise.reject(new Error("network down")),
        }),
        [status],
      );
      return <AuthContextProvider value={value}>{children}</AuthContextProvider>;
    }
    const router = createMemoryRouter(createAppRoutes(), { initialEntries: ["/app/settings"], future: routerFutureFlags });
    render(<App AuthProvider={FailingSignOut} router={router} queryClient={createQueryClient()} />);
    const user = userEvent.setup();

    await user.click(within(await sidebar()).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    act(() => setDemoSession("loading"));

    expect(await screen.findByText("Checking your sign-in…")).toBeVisible();
    expect(screen.queryByText("Signing out…")).not.toBeInTheDocument();
  });

  it("after 'Sign in again', offers sign-in with the way back to the page if its code is slow (G-09)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { router } = renderWithPageOnItsWay("auth");
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    act(() => reportSessionExpired());

    await user.click(await screen.findByRole("button", { name: "Sign in again" }));

    expect(await screen.findByText("Signing out…", { selector: '[role="status"]' })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/auth?redirect=%2Fapp%2Fsettings");
    expect(screen.queryByRole("link", { name: "Go to the home page" })).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/settings");
  });
});

describe("inside the shell", () => {
  it("draws a full-page loader a page renders as the plain one, never as a second shell", async () => {
    renderWithSession({}, "/app/watchlist", { watchlist: () => Promise.resolve({ Component: FullPageLoader }) });

    // In the shell's <main>: the router's own loader, before the route's code is in, has no shell around it.
    const main = await screen.findByRole("main");
    expect(await within(main).findByText("Loading…", { selector: '[role="status"]' })).toBeVisible();
    expect(screen.getAllByRole("complementary", { name: "Sidebar" })).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.queryByText("Checking your sign-in…")).not.toBeInTheDocument();
  });
});

describe("the term block (SH-09)", () => {
  it("opens the term menu without hiding the rest of the shell from assistive tech", async () => {
    const { user } = renderWithSession({});
    await heading("AI Chat");

    await user.click(await screen.findByRole("button", { name: /^Term/ }));

    expect(await screen.findByRole("menu")).toBeVisible();
    // A modal menu would mark everything else aria-hidden while its controls stay focusable
    // (axe: aria-hidden-focus); role queries skip aria-hidden content, so these would not be found.
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(within(await sidebar()).getByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });
});

describe("counts in the rail (DESIGN-SPEC e)", () => {
  it("prints the chats, the term’s schedules and the watchlist against its 5 slots, as the API lists them", async () => {
    renderWithSession({});
    const rail = await sidebar();
    const [chats, schedules, watched] = await Promise.all([
      demoListLength("/api/chat/threads"),
      demoListLength(`/api/schedules?term=${WINTER.code}`),
      demoListLength(`/api/watchlist?term=${WINTER.code}`),
    ]);
    await waitFor(() => expect(railLink(rail, counted("Watchlist", `${watched}/5`))).toBeVisible());
    expect(railLink(rail, counted("AI Chat", String(chats)))).toBeVisible();
    expect(railLink(rail, counted("Schedule", String(schedules)))).toBeVisible();
    // The catalogue's size, from the course explorer's first search; Settings has nothing to count.
    await waitFor(() => expect(railLink(rail, counted("Courses", "\\d[\\d,]*"))).toBeVisible());
    expect(railLink(rail, "Settings")).toBeVisible();
  });

  it("asks for no term’s data before the term is resolved (G-13)", async () => {
    const requested: string[] = [];
    const record = ({ request }: { request: Request }) => void requested.push(new URL(request.url).pathname);
    server.events.on("request:start", record);
    onTestFinished(() => server.events.removeListener("request:start", record));
    vi.mocked(useTerms).mockImplementation(() =>
      useQuery<TermList, ApiError>({ queryKey: termsQueryKey, queryFn: () => new Promise<TermList>(() => undefined) }),
    );
    vi.mocked(useSelectedTerm).mockReturnValue(null);
    renderWithSession({});

    await waitFor(() => expect(requested).toContain("/api/chat/threads"));
    expect(requested).not.toContain("/api/schedules");
    expect(requested).not.toContain("/api/watchlist");
    expect(requested).not.toContain("/api/courses/search");
  });

  it("drops the term’s counts when the term goes away, and keeps the chats'", async () => {
    vi.mocked(useSelectedTerm).mockImplementation(() => {
      const data = useFixedTerms().data;
      return data === undefined ? null : resolveSelectedTerm(data, null);
    });
    const { queryClient } = renderWithSession({});
    const rail = await sidebar();
    await waitFor(() => expect(railLink(rail, counted("Watchlist", "\\d+/5"))).toBeVisible());
    expect(railLink(rail, counted("Schedule", "\\d+"))).toBeVisible();

    // The terms are fetched again and none is open any more.
    act(() => {
      queryClient.setQueryData<TermList>(termsQueryKey, { terms: [], currentTermCode: WINTER.code });
    });

    expect(await within(rail).findByText("None open")).toBeVisible();
    expect(railLink(rail, "Schedule")).toBeVisible();
    expect(railLink(rail, "Courses")).toBeVisible();
    expect(railLink(rail, "Watchlist")).toBeVisible();
    expect(railLink(rail, counted("AI Chat", "\\d+"))).toBeVisible();
  });

  it("prints no count where its request failed, and keeps the others", async () => {
    server.use(http.get("*/api/watchlist", () => HttpResponse.json({ detail: "Database unavailable" }, { status: 503 })));
    renderWithSession({});
    const rail = await sidebar();

    await waitFor(() => expect(railLink(rail, counted("Schedule", "\\d+"))).toBeVisible());
    expect(railLink(rail, "Watchlist")).toBeVisible();
  });
});

describe("offline strip (G-26)", () => {
  const PAUSES = /Search, seat counts and chat pause until you’re back\./;
  const strips = () => screen.queryAllByText(PAUSES);
  const goOffline = () => act(() => onlineManager.setOnline(false));
  beforeEach(() => {
    onTestFinished(() => act(() => onlineManager.setOnline(true)));
  });

  /** A page that draws the strip under its head, as /app pages do. */
  function CoursesWithStrip() {
    return (
      <>
        <PageHeader title="Courses" />
        <PageOfflineStrip showing="courses" dataUpdatedAt={Date.now()} />
        <p>Course list</p>
      </>
    );
  }
  /** A page that draws none. */
  function BareWatchlist() {
    return <h1>Watchlist</h1>;
  }
  const pages = {
    courses: () => Promise.resolve({ Component: CoursesWithStrip }),
    watchlist: () => Promise.resolve({ Component: BareWatchlist }),
  };

  it("leaves the strip to a page that draws its own, right under the page’s head, and draws none of its own", async () => {
    renderWithSession({}, "/app/courses", pages);
    const head = await heading("Courses");
    goOffline();

    expect(strips()).toHaveLength(1);
    const [strip] = strips();
    expect(strip).toHaveTextContent(/^You’re offline\. Showing courses as they were at \d{2}:\d{2}\./);
    expect(head.compareDocumentPosition(strip ?? head) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip?.closest("[role=status]")).toHaveClass("sticky", "top-page-head");
  });

  it("draws the strip itself, above the page, for a page that draws none, and steps aside again for one that does", async () => {
    const { user } = renderWithSession({}, "/app/watchlist", pages);
    const watchlist = await heading("Watchlist");
    goOffline();

    expect(strips()).toHaveLength(1);
    const [strip] = strips();
    expect(watchlist.compareDocumentPosition(strip ?? watchlist) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    await user.click(within(await railNav()).getByRole("link", { name: /^Courses/ }));
    await heading("Courses");
    expect(strips()).toHaveLength(1);
    expect(strips()[0]).toHaveTextContent(/Showing courses as they were at/);

    await user.click(within(await railNav()).getByRole("link", { name: /^Watchlist/ }));
    await heading("Watchlist");
    expect(strips()).toHaveLength(1);
    expect(strips()[0]).not.toHaveTextContent(/Showing courses/);
  });

  it("says so while the terms cannot load, where no page is drawn yet", async () => {
    vi.mocked(useTerms).mockImplementation(() =>
      useQuery<TermList, ApiError>({ queryKey: termsQueryKey, queryFn: () => new Promise<TermList>(() => undefined) }),
    );
    vi.mocked(useSelectedTerm).mockReturnValue(null);
    renderWithSession({});
    await screen.findByText("Loading terms…");
    goOffline();

    expect(strips()).toHaveLength(1);
  });
});

describe("the chat history in the rail (DESIGN-SPEC e)", () => {
  /** Stands in for the chat page: its history goes to the rail, and it says whether it went. */
  function ChatWithHistory() {
    const inRail = useRailShowsChatHistory();
    return (
      <>
        <h1>AI Chat</h1>
        <p>{inRail ? "History in the rail" : "History on the page"}</p>
        <RailChatHistory>
          <ul aria-label="Chats">
            <li>
              <a href="/app/chat/1">I need to take CS 341 next term</a>
            </li>
          </ul>
        </RailChatHistory>
      </>
    );
  }
  const pages = { chat: () => Promise.resolve({ Component: ChatWithHistory }) };

  it("draws the chat page’s history in the rail, right under AI Chat", async () => {
    renderWithSession({}, "/app/chat", pages);
    await heading("AI Chat");
    const nav = await railNav();

    const history = await within(nav).findByRole("list", { name: "Chats" });
    const [chat, schedule] = [within(nav).getByRole("link", { name: /^AI Chat/ }), within(nav).getByRole("link", { name: /^Schedule/ })];
    expect(history.closest("li")).toBe(chat.closest("li"));
    expect(chat.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(schedule.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByText("History in the rail")).toBeVisible();
  });

  it("leaves it to the page while the rail shows icons only, and takes it back when the rail opens", async () => {
    setSidebarCollapsed(true);
    const { user } = renderWithSession({}, "/app/chat", pages);
    await heading("AI Chat");

    expect(screen.getByText("History on the page")).toBeVisible();
    expect(screen.queryByRole("list", { name: "Chats" })).not.toBeInTheDocument();

    await user.click(await sidebarToggle());
    expect(await within(await railNav()).findByRole("list", { name: "Chats" })).toBeVisible();
    expect(screen.getByText("History in the rail")).toBeVisible();
  });

  it("leaves it to the page on a phone, where the rail is hidden", async () => {
    matchOnly(RAIL_HIDDEN_WIDTHS);
    renderWithSession({}, "/app/chat", pages);
    await heading("AI Chat");

    expect(screen.getByText("History on the page")).toBeVisible();
    expect(screen.queryByRole("list", { name: "Chats" })).not.toBeInTheDocument();
  });
});

describe("keyboard (G-21)", () => {
  it("reaches every shell control with Tab, each with a name, in reading order", async () => {
    const { user } = renderWithSession({});
    await heading("AI Chat");
    // The term menu's code loads on its own, as there are two terms to choose from.
    await screen.findByRole("button", { name: /^Term/ });
    // On the chat, the rail lists the recent chats under AI Chat once the list has loaded.
    await screen.findByRole("button", { name: "All chats · 3 of 30" });

    const expected: (string | RegExp)[] = [
      "Skip to content",
      "GoodbyeQuest, home",
      "Sidebar labels",
      /^Term/,
      /^AI Chat/,
      "New chat",
      "Chat from 17 Nov",
      /^I need to take CS 341 next term/,
      /^What are some easy humanities electives/,
      "All chats · 3 of 30",
      /^Schedule/,
      /^Courses/,
      /^Watchlist/,
      "Settings",
      // The theme choice is one stop: the arrow keys move inside it.
      "System",
      "Sign out",
      // The phone header and tab bar: hidden by CSS on wide screens, so the browser skips them there.
      "Account, term and sign out",
    ];
    for (const name of expected) {
      await user.tab();
      expect(document.activeElement).toHaveAccessibleName(name);
    }

    // The page's own controls come next. From the end of the document, Shift+Tab walks the tab bar back.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    for (const name of ["Settings", "Watchlist", "Courses", "Schedule", "Chat"]) {
      await user.tab({ shift: true });
      expect(document.activeElement).toHaveAccessibleName(name);
    }
  });

  it("skips to the page with the first Tab and Enter", async () => {
    const { user } = renderWithSession({});
    await heading("AI Chat");

    const historyLength = window.history.length;

    await user.tab();
    await user.keyboard("{Enter}");

    expect(screen.getByRole("main")).toHaveFocus();
    // Following the "#main-content" link would add a history entry, so Back would not leave the page.
    expect(window.location.hash).toBe("");
    expect(window.history.length).toBe(historyLength);
  });

  it("collapses the sidebar with the keyboard", async () => {
    const { user } = renderWithSession({});
    const toggle = await sidebarToggle();
    toggle.focus();

    await user.keyboard(" ");

    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("opens a page from the navigation with Enter", async () => {
    const { user } = renderWithSession({});
    await heading("AI Chat");
    within(await railNav()).getByRole("link", { name: /^Courses/ }).focus();

    await user.keyboard("{Enter}");

    expect(await heading("Courses")).toBeVisible();
  });
});

describe("page loading (map 5.10)", () => {
  it("says a page is loading, visibly and to screen readers, while its code downloads, and keeps the current page meanwhile", async () => {
    const watchlistCode = deferred<{ Component: () => ReactNode }>();
    const { user } = renderWithSession({}, "/app/chat", { watchlist: () => watchlistCode.promise });
    await heading("AI Chat");
    const main = screen.getByRole("main");
    // The line pinned at the top of <main>; the page's own offline notice is a live region too.
    const status = within(main)
      .getAllByRole("status")
      .find((region) => region.parentElement === main);
    if (status === undefined) throw new Error("The page-loading line is not at the top of <main>");
    expect(main).toHaveAttribute("aria-busy", "false");
    expect(status).toBeEmptyDOMElement();
    // Drawn over the page, in a box of no height, so the page does not move down when it shows.
    expect(status).toHaveClass("sticky", "h-0");

    await user.click(within(await railNav()).getByRole("link", { name: /^Watchlist/ }));

    expect(main).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveTextContent("Loading page…");
    expect(within(status).getByText("Loading page…").closest(".sr-only")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "AI Chat" })).toBeVisible();

    watchlistCode.resolve({ Component: () => <h1>Watchlist page</h1> });

    expect(await heading("Watchlist page")).toBeVisible();
    expect(main).toHaveAttribute("aria-busy", "false");
    expect(status).toBeEmptyDOMElement();
  });
});

describe("layout (SH-15)", () => {
  it("sizes the shell and the sidebar with dynamic viewport units, so phone toolbars hide nothing", async () => {
    renderWithSession({});
    const container = await sidebar();
    expect(container).toHaveClass("h-dvh");
    expect(container.parentElement).toHaveClass("h-dvh");
    expect(screen.getByRole("main")).toHaveClass("min-h-0", "flex-1", "overflow-auto");
  });

  it("positions the scrolling page area, so a page’s screen-reader-only text is placed inside it, not against the document", async () => {
    renderWithSession({});
    await sidebar();
    expect(screen.getByRole("main")).toHaveClass("relative");
  });
});
