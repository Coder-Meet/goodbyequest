import { render, type RenderResult } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactElement } from "react";
import { ApiProvider } from "@/api/ApiProvider";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { AuthContextValue, AuthUser } from "@/auth/types";
import { DEMO_TOKEN, DEMO_USER } from "@/demo/demoSession";
import { createTestQueryClient } from "@/test/queryClient";

/**
 * Test support for Settings: one group on its own, under a session with the given account (null
 * while the session loads) and the demo backend's token, so its requests reach the shared test server.
 */
export function renderInSession(
  ui: ReactElement,
  { account = DEMO_USER }: { account?: AuthUser | null } = {},
): RenderResult & { user: UserEvent } {
  const session: AuthContextValue = {
    status: account === null ? "loading" : "signedIn",
    user: account,
    getToken: () => Promise.resolve(DEMO_TOKEN),
    signOut: () => Promise.resolve(),
  };
  const result = render(
    <AuthContextProvider value={session}>
      <ApiProvider queryClient={createTestQueryClient()}>{ui}</ApiProvider>
    </AuthContextProvider>,
  );
  return { ...result, user: userEvent.setup() };
}

/** A promise the test settles by hand, to hold a request in flight. */
export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
