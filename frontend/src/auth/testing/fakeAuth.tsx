import type { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useMemo } from "react";
import { createMemoryRouter, type RouteObject, RouterProvider } from "react-router-dom";
import { vi } from "vitest";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { ApiProvider } from "@/api/ApiProvider";
import { createQueryClient } from "@/api/queryClient";
import { routerFutureFlags } from "@/app/router";
import { AuthContextProvider } from "../AuthContext";
import type { AuthContextValue, AuthUser } from "../types";

// Test support for src/auth: a session the test drives by hand, mounted the way the real
// providers mount theirs. Only test files import this.

export const ALICE: AuthUser = { id: "user_alice", email: "alice@uwaterloo.ca", name: "Alice", avatarUrl: null };
export const BOB: AuthUser = { id: "user_bob", email: "bob@uwaterloo.ca", name: "Bob", avatarUrl: null };

interface FakeAuthState {
  status: AuthContextValue["status"];
  user: AuthUser | null;
}

/** The token the fake hands out for a user, so a test can tell whose request it is. */
export const tokenFor = (user: AuthUser) => `token-for-${user.id}`;

export function createFakeAuth(initial: FakeAuthState) {
  const state = createStore<FakeAuthState>(() => initial);
  const endSession = () => state.setState({ status: "signedOut", user: null });
  // Ends the session by default; a test replaces the implementation to hold or fail the sign-out.
  const signOut = vi.fn<() => Promise<void>>(() => {
    endSession();
    return Promise.resolve();
  });

  function FakeAuthProvider({ children }: { children: ReactNode }) {
    const { status, user } = useStore(state);
    const value = useMemo<AuthContextValue>(
      () => ({
        status,
        user,
        getToken: () => {
          const current = state.getState().user;
          return Promise.resolve(current === null ? null : tokenFor(current));
        },
        signOut: () => signOut(),
      }),
      [status, user],
    );
    return <AuthContextProvider value={value}>{children}</AuthContextProvider>;
  }

  return {
    Provider: FakeAuthProvider,
    signOut,
    signInAs: (user: AuthUser) => state.setState({ status: "signedIn", user }),
    setLoading: () => state.setState({ status: "loading", user: null }),
    /** The session ends without the app asking (another tab, Clerk noticing it expired). */
    endSession,
  };
}

type FakeAuth = ReturnType<typeof createFakeAuth>;

/** Mounts `routes` on a memory router below the fake session and a real query client. */
export function renderWithFakeAuth({
  auth,
  routes,
  initialEntry,
  queryClient = createQueryClient(),
}: {
  auth: FakeAuth;
  routes: RouteObject[];
  initialEntry: string;
  queryClient?: QueryClient;
}) {
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry], future: routerFutureFlags });
  /** Every URL the router has shown, starting with the first. */
  const visited = [initialEntry];
  router.subscribe(({ location }) => {
    const url = location.pathname + location.search + location.hash;
    if (visited.at(-1) !== url) visited.push(url);
  });
  const user = userEvent.setup();
  const result = render(
    <auth.Provider>
      <ApiProvider queryClient={queryClient}>
        <RouterProvider router={router} future={{ v7_startTransition: true }} />
      </ApiProvider>
    </auth.Provider>,
  );
  const url = () => router.state.location.pathname + router.state.location.search + router.state.location.hash;
  return { ...result, router, queryClient, user, visited, url };
}
