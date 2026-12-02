import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter } from "react-router-dom";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { ClerkRouterNavigation } from "@/auth/clerk/ClerkAuthProvider";
import { EmailCodeFlowProvider } from "@/auth/EmailCodeFlowContext";
import { AuthFlowError, type EmailCodeFlow } from "@/auth/flow";
import type { AuthContextValue, AuthProviderComponent } from "@/auth/types";
import { type EnvResult, parseEnv } from "@/config/env";
import { server } from "@/test/server";
import { type BootOptions, bootScreen } from "./boot";
import { appRoutes, routerFutureFlags } from "./router";

const KEY = "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k";

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => null }));

const SIGNED_OUT: AuthContextValue = { status: "signedOut", user: null, getToken: () => Promise.resolve(null), signOut: () => Promise.resolve() };
const SIGNED_IN: AuthContextValue = {
  status: "signedIn",
  user: { id: "user_boot", email: "boot@uwaterloo.ca", name: null, avatarUrl: null },
  getToken: () => Promise.resolve("token"),
  signOut: () => Promise.resolve(),
};

/** A sign-in flow that is never used: every real provider publishes one, and /auth reads it. */
const notReady = () => Promise.reject(new AuthFlowError("not_ready", "Still loading, please try again in a moment."));
const NO_FLOW: EmailCodeFlow = { ready: false, start: notReady, resend: notReady, verify: notReady };

/** A fixed session; signed out is enough to render the public pages. */
function fakeAuthProvider(session: AuthContextValue = SIGNED_OUT): AuthProviderComponent {
  return function FakeAuthProvider({ children }: { children: ReactNode }) {
    return (
      <AuthContextProvider value={session}>
        <EmailCodeFlowProvider value={NO_FLOW}>{children}</EmailCodeFlowProvider>
      </AuthContextProvider>
    );
  };
}

const memoryRouter = (route: string) => createMemoryRouter(appRoutes, { initialEntries: [route], future: routerFutureFlags });

function options(overrides: Partial<BootOptions>): BootOptions {
  return {
    startDemo: null,
    readEnv: () => parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: KEY }),
    createLiveAuthProvider: () => fakeAuthProvider(),
    createRouter: () => memoryRouter("/"),
    ...overrides,
  };
}

async function show(bootOptions: BootOptions) {
  render(<>{await bootScreen(bootOptions)}</>);
}

describe("bootScreen", () => {
  it("shows a configuration screen, not a blank page, when the Clerk key is missing (G-20, BUG-28)", async () => {
    const createLiveAuthProvider = vi.fn(() => fakeAuthProvider());
    await show(options({ readEnv: () => parseEnv({}), createLiveAuthProvider }));

    expect(screen.getByRole("heading", { name: "GoodbyeQuest is not configured correctly" })).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("VITE_CLERK_PUBLISHABLE_KEY is not set.");
    expect(createLiveAuthProvider).not.toHaveBeenCalled();
  });

  it("shows the configuration screen when the Clerk key is not a publishable key (G-20)", async () => {
    await show(options({ readEnv: () => parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: "sk_live_secret" }) }));

    expect(screen.getByRole("listitem")).toHaveTextContent("VITE_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key");
    expect(document.body).not.toHaveTextContent("sk_live_secret");
  });

  it("starts the app with the live auth provider built from the key", async () => {
    const keys: string[] = [];
    await show(
      options({
        createLiveAuthProvider: (key) => {
          keys.push(key);
          return fakeAuthProvider();
        },
      }),
    );

    expect(keys).toEqual([KEY]);
    expect(await screen.findByRole("heading", { level: 1, name: "Goodbye, Quest." })).toBeVisible();
  });

  it("gives Clerk the router’s navigation, so Clerk’s own redirects stay inside the app", async () => {
    const router = memoryRouter("/");
    const navigations: ClerkRouterNavigation[] = [];
    await show(
      options({
        createRouter: () => router,
        createLiveAuthProvider: (_key, navigation) => {
          navigations.push(navigation);
          return fakeAuthProvider();
        },
      }),
    );
    await screen.findByRole("heading", { level: 1, name: "Goodbye, Quest." });
    const navigation = navigations.at(0);
    if (navigation === undefined) throw new Error("Clerk was not given the router’s navigation");

    act(() => navigation.push("/auth?redirect=%2Fapp%2Fchat"));
    await waitFor(() => expect(router.state.location).toMatchObject({ pathname: "/auth", search: "?redirect=%2Fapp%2Fchat" }));
    expect(router.state.historyAction).toBe("PUSH");

    act(() => navigation.replace("/"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it.each([
    ["the origin VITE_API_URL names", { VITE_API_URL: "https://api.example.test/" }, "https://api.example.test"],
    ["same-origin /api when VITE_API_URL is unset", {}, window.location.origin],
  ])("calls %s", async (_name, apiEnv, origin) => {
    const requested: string[] = [];
    const record = ({ request }: { request: Request }) => void requested.push(request.url);
    server.events.on("request:start", record);
    onTestFinished(() => server.events.removeListener("request:start", record));

    await show(
      options({
        readEnv: () => parseEnv({ VITE_CLERK_PUBLISHABLE_KEY: KEY, ...apiEnv }),
        createLiveAuthProvider: () => fakeAuthProvider(SIGNED_IN),
        createRouter: () => memoryRouter("/app/chat"),
      }),
    );

    // The term gate's first request, once the signed-in shell mounts.
    await waitFor(() => expect(requested).toContain(`${origin}/api/terms`));
  });

  it("in a demo build, starts with the demo’s auth provider and never reads the environment", async () => {
    const readEnv = vi.fn((): EnvResult => parseEnv({}));
    const createLiveAuthProvider = vi.fn(() => fakeAuthProvider());
    await show(
      options({ startDemo: () => Promise.resolve({ AuthProvider: fakeAuthProvider() }), readEnv, createLiveAuthProvider }),
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Goodbye, Quest." })).toBeVisible();
    expect(readEnv).not.toHaveBeenCalled();
    expect(createLiveAuthProvider).not.toHaveBeenCalled();
  });

  it("shows the crash screen, and logs why, when demo mode refuses to start", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refusal = new Error("Demo mode refuses to run on the production site.");
    await show(options({ startDemo: () => Promise.reject(refusal) }));

    expect(screen.getByRole("heading", { name: "This page broke." })).toBeVisible();
    expect(log).toHaveBeenCalledWith("The app could not start", refusal);
  });
});
