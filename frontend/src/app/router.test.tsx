import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter, useParams } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/api/queryClient";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { AuthContextValue } from "@/auth/types";
import { DEMO_TOKEN } from "@/demo/demoSession";
import { renderWithProviders } from "@/test/render";
import { App } from "./App";
import { pageLoaders } from "./pages";
import { reloadPage } from "./reload";
import { createAppRoutes, routerFutureFlags } from "./router";
import { useDocumentTitle } from "./useDocumentTitle";

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => <div data-testid="vercel-analytics" /> }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => <div data-testid="vercel-speed-insights" /> }));
// jsdom cannot reload; the SH-02 test checks that Retry asks for one.
vi.mock("./reload", () => ({ reloadPage: vi.fn() }));

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
/** The rail, which holds the shell's navigation on wide screens (the phone tab bar is the other). */
const rail = () => screen.queryByRole("complementary", { name: "Sidebar" });
const mainNav = () => {
  const aside = rail();
  return aside === null ? null : within(aside).getByRole("navigation", { name: "Main" });
};
const railLink = (name: RegExp) => {
  const nav = mainNav();
  if (nav === null) throw new Error("The rail is not on screen");
  return within(nav).getByRole("link", { name });
};

describe("public routes", () => {
  it("serves the landing page at /", async () => {
    renderWithProviders({ route: "/", auth: "signedOut" });
    expect(await heading("Goodbye, Quest.")).toBeVisible();
  });

  it("serves the sign-in page at /auth", async () => {
    renderWithProviders({ route: "/auth", auth: "signedOut" });
    expect(await heading("Sign in with your UW email.")).toBeVisible();
  });

  it.each(["/sign-in", "/sign-in/factor-one", "/sign-up/verify-email-address"])(
    "redirects the old Clerk path %s to /auth, keeping the query string and replacing the history entry",
    async (path) => {
      const { router } = renderWithProviders({ route: `${path}?redirect=%2Fapp%2Fwatchlist`, auth: "signedOut" });
      expect(await heading("Sign in with your UW email.")).toBeVisible();
      expect(router.state.location).toMatchObject({ pathname: "/auth", search: "?redirect=%2Fapp%2Fwatchlist" });
      expect(router.state.historyAction).toBe("REPLACE");
    },
  );

  it("serves the component gallery outside production builds", async () => {
    renderWithProviders({ route: "/__gallery", auth: "signedOut" });
    expect(await heading("Component gallery")).toBeVisible();
  });
});

describe("404 (SH-12, SH-13, BUG-58)", () => {
  it("shows a 404 for an unknown URL, without the shell, whose link home stays in the app", async () => {
    const { router, user } = renderWithProviders({ route: "/nope/nothing", auth: "signedOut" });
    expect(await heading("Page not found")).toBeVisible();
    expect(rail()).not.toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading", { level: 2, name: "This page isn’t offered this term." })).toBeVisible();
    expect(main).toHaveTextContent("Nothing in GoodbyeQuest lives at /nope/nothing. The link may be old, or mistyped.");
    expect(within(main).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth");
    // The address printed as a course row; no term is resolved out here, so its column says so.
    expect(within(main).getByText("ERR 404")).toBeInTheDocument();
    expect(within(main).getByText("Sections · this term")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Back to home" }));

    expect(await heading("Goodbye, Quest.")).toBeVisible();
    expect(router.state).toMatchObject({ location: { pathname: "/" }, historyAction: "PUSH" });
  });

  it("shows the 404 inside the shell for an unknown /app URL, with a link to the chat that stays in the app", async () => {
    const { router, user } = renderWithProviders({ route: "/app/nope" });
    expect(await heading("Page not found")).toBeVisible();
    expect(mainNav()).toBeVisible();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    expect(main).toHaveTextContent("Nothing in GoodbyeQuest lives at /app/nope. The link may be old, or mistyped.");
    expect(within(main).getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/app/courses");
    // The row's sections column names the term the gate resolved, as the course list does.
    expect(within(main).getByText("ERR 404")).toBeInTheDocument();
    expect(within(main).getByText("Sections · Winter 2027")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Go to AI Chat" }));

    expect(await heading("AI Chat")).toBeVisible();
    // The chat opens the last conversation in place of the pushed /app/chat (CH-02).
    await waitFor(() => expect(router.state).toMatchObject({ location: { pathname: "/app/chat/9301" }, historyAction: "REPLACE" }));
  });
});

describe("app routes, signed in", () => {
  it.each([
    ["/app/chat", "AI Chat", "Chat from 17 Nov"],
    ["/app/chat/9254", "AI Chat", "What are some easy humanities electives I can take as a CS student? Ideally well rated."],
    ["/app/schedule", "Schedule", null],
    ["/app/schedule?schedule=412", "Schedule", null],
    ["/app/courses", "Courses", null],
    ["/app/courses/CS%20135", "CS 135 Designing Functional Programs", null],
    ["/app/professors/6163", "Professor Robert Garbary", null],
    ["/app/watchlist", "Watchlist", null],
    ["/app/watchlist?unsubscribe=true", "Watchlist", null],
    ["/app/settings", "Settings", null],
  ])("serves %s inside the shell", async (route, title, detail) => {
    renderWithProviders({ route });
    expect(await heading(title)).toBeVisible();
    if (detail !== null) expect(await within(screen.getByRole("main")).findByText(detail)).toBeVisible();
    expect(mainNav()).toBeVisible();
  });

  it("redirects /app to the chat, replacing the history entry (SH-03)", async () => {
    const { router } = renderWithProviders({ route: "/app" });
    expect(await heading("AI Chat")).toBeVisible();
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9301"));
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it.each([
    ["/app/courses/CS%20135", "Courses"],
    ["/app/professors/6163", "Courses"],
    ["/app/chat/9254", "AI Chat"],
    ["/app/settings", "Settings"],
  ])("marks the destination of %s as the current page: %s (SH-04, SH-05)", async (route, label) => {
    renderWithProviders({ route });
    await waitFor(() => expect(mainNav()).not.toBeNull());
    const current = within(mainNav() ?? document.body)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(new RegExp(`^${label}`));
  });

  it("navigates between pages without leaving the shell", async () => {
    const { user } = renderWithProviders({ route: "/app/chat" });
    await heading("AI Chat");
    await user.click(railLink(/^Watchlist/));
    expect(await heading("Watchlist")).toBeVisible();
    expect(mainNav()).toBeVisible();
  });
});

describe("the auth guard on /app (SH-01)", () => {
  it.each(["/app", "/app/chat", "/app/courses/CS%20135", "/app/settings", "/app/nope"])(
    "sends a signed-out visitor from %s to /auth, replacing the history entry",
    async (route) => {
      const { router } = renderWithProviders({ route, auth: "signedOut" });
      expect(await heading("Sign in with your UW email.")).toBeVisible();
      expect(router.state.location.pathname).toBe("/auth");
      expect(router.state.historyAction).toBe("REPLACE");
      expect(mainNav()).not.toBeInTheDocument();
    },
  );

  it("shows the full-screen loader, not the page and not a redirect, while the session loads", async () => {
    const loading: AuthContextValue = {
      status: "loading",
      user: null,
      getToken: () => Promise.resolve(null),
      signOut: () => Promise.resolve(),
    };
    const AuthProvider = ({ children }: { children: ReactNode }) => (
      <AuthContextProvider value={loading}>{children}</AuthContextProvider>
    );
    const router = createMemoryRouter(createAppRoutes(), { initialEntries: ["/app/chat"], future: routerFutureFlags });
    render(<App AuthProvider={AuthProvider} router={router} queryClient={createQueryClient()} />);

    // Until the route's code has loaded, the router shows the plain loader; wait for the guard's own.
    await waitFor(() => expect(router.state.initialized).toBe(true));
    expect(await screen.findByText("Checking your sign-in…")).toBeVisible();
    expect(router.state.location.pathname).toBe("/app/chat");
    expect(screen.queryByRole("heading", { name: "AI Chat" })).not.toBeInTheDocument();
    // Drawn in the shell: the destinations and the theme work, nothing waits on the account yet.
    expect(mainNav()).toBeVisible();
    expect(within(rail() ?? document.body).getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Account, term and sign out" })).not.toBeInTheDocument();
  });

  it("offers Retry instead of loading forever when the session has not loaded after 10 seconds (SH-02, BUG-28)", async () => {
    // Fake timers that still move with real time, so the route's code can load.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const AuthProvider = ({ children }: { children: ReactNode }) => (
        <AuthContextProvider
          value={{ status: "loading", user: null, getToken: () => Promise.resolve(null), signOut: () => Promise.resolve() }}
        >
          {children}
        </AuthContextProvider>
      );
      const router = createMemoryRouter(createAppRoutes(), { initialEntries: ["/app/chat"], future: routerFutureFlags });
      render(<App AuthProvider={AuthProvider} router={router} queryClient={createQueryClient()} />);
      await waitFor(() => expect(router.state.initialized).toBe(true));
      // The router commits the guard's frame in a transition, after `initialized`. Its 10-second
      // timer starts when it mounts, so wait for it before moving the clock.
      expect(await screen.findByText("Checking your sign-in…")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(10_000));

      expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Still checking after 10 seconds. The sign-in service may be slow, or blocked by your network or a browser extension.",
      );
      expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");

      // Retry starts the page again: the guard's loader keeps its default, a reload.
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(reloadPage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("document titles (G-04)", () => {
  it.each([
    ["/", "signedOut", "GoodbyeQuest · Plan your whole term in one place"],
    ["/auth", "signedOut", "Sign in · GoodbyeQuest"],
    ["/nope", "signedOut", "Page not found · GoodbyeQuest"],
    ["/app/chat", "signedIn", "AI Chat · GoodbyeQuest"],
    ["/app/chat/9254", "signedIn", "AI Chat · GoodbyeQuest"],
    ["/app/schedule", "signedIn", "Schedule · GoodbyeQuest"],
    ["/app/courses", "signedIn", "Courses · GoodbyeQuest"],
    ["/app/courses/CS%20135", "signedIn", "CS 135 · GoodbyeQuest"],
    ["/app/professors/6163", "signedIn", "Robert Garbary · GoodbyeQuest"],
    ["/app/watchlist", "signedIn", "Watchlist · GoodbyeQuest"],
    ["/app/settings", "signedIn", "Settings · GoodbyeQuest"],
    ["/app/nope", "signedIn", "Page not found · GoodbyeQuest"],
  ] as const)("titles %s as %j", async (route, auth, title) => {
    renderWithProviders({ route, auth });
    await waitFor(() => expect(document.title).toBe(title));
  });

  it("follows the page as the user moves around", async () => {
    const { user } = renderWithProviders({ route: "/app/chat" });
    await waitFor(() => expect(document.title).toBe("AI Chat · GoodbyeQuest"));
    await heading("AI Chat");
    await user.click(railLink(/^Courses/));
    await waitFor(() => expect(document.title).toBe("Courses · GoodbyeQuest"));
  });

  it("lets a page name the tab more precisely, and gives the route’s title back when it has no name or leaves", async () => {
    function ProfessorPage() {
      const { professorId } = useParams();
      useDocumentTitle(professorId === "6163" ? "Brad Lushman" : null);
      return <h1>Professor</h1>;
    }
    const AuthProvider = ({ children }: { children: ReactNode }) => (
      <AuthContextProvider
        value={{
          status: "signedIn",
          user: { id: "user-a", email: "a@uwaterloo.ca", name: null, avatarUrl: null },
          getToken: () => Promise.resolve(DEMO_TOKEN),
          signOut: () => Promise.resolve(),
        }}
      >
        {children}
      </AuthContextProvider>
    );
    const router = createMemoryRouter(
      createAppRoutes({ ...pageLoaders, professor: () => Promise.resolve({ Component: ProfessorPage }) }),
      { initialEntries: ["/app/professors/6163"], future: routerFutureFlags },
    );
    render(<App AuthProvider={AuthProvider} router={router} queryClient={createQueryClient()} />);

    await waitFor(() => expect(document.title).toBe("Brad Lushman · GoodbyeQuest"));
    // The same page, now without a name to give (as while one loads): the route's title shows.
    await act(() => router.navigate("/app/professors/1"));
    await waitFor(() => expect(document.title).toBe("Professor · GoodbyeQuest"));
    await userEvent.setup().click(railLink(/^Watchlist/));
    await waitFor(() => expect(document.title).toBe("Watchlist · GoodbyeQuest"));
  });
});

describe("analytics (G-05)", () => {
  it.each([
    ["/", "signedOut"],
    ["/auth", "signedOut"],
    ["/app/chat", "signedIn"],
    ["/nope", "signedOut"],
  ] as const)("mounts Vercel Analytics and Speed Insights on %s", async (route, auth) => {
    renderWithProviders({ route, auth });
    await waitFor(() => {
      expect(screen.getByTestId("vercel-analytics")).toBeInTheDocument();
      expect(screen.getByTestId("vercel-speed-insights")).toBeInTheDocument();
    });
  });
});

describe("offline banner (G-26)", () => {
  it.each([
    ["/", "signedOut"],
    ["/app/courses", "signedIn"],
  ] as const)("is mounted on %s and says so when the browser goes offline", async (route, auth) => {
    renderWithProviders({ route, auth });
    await screen.findByRole("heading", { level: 1 });

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    try {
      // One strip: inside the shell the page draws it under its head and the app-wide one steps aside.
      const strips = screen.getAllByText(/Search, seat counts and chat pause until you’re back\./);
      expect(strips).toHaveLength(1);
      expect(strips[0]).toBeVisible();
    } finally {
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
    }
  });
});

describe("toasts (G-18)", () => {
  it("has one toast region, at the top centre", async () => {
    renderWithProviders({ route: "/", auth: "signedOut" });
    await heading("Goodbye, Quest.");
    const { notify } = await import("@/lib/notify");
    notify.success("Saved");
    const toast = await screen.findByText("Saved");
    expect(toast.closest("[data-sonner-toaster]")).toMatchObject({
      dataset: { xPosition: "center", yPosition: "top" },
    });
    expect(document.querySelectorAll("[data-sonner-toaster]")).toHaveLength(1);
  });
});
