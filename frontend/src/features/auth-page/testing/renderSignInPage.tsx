import { useLocation } from "react-router-dom";
import { type Mock, vi } from "vitest";
import { EmailCodeFlowProvider } from "@/auth/EmailCodeFlowContext";
import type { EmailCodeFlow } from "@/auth/flow";
import { ALICE, createFakeAuth, renderWithFakeAuth } from "@/auth/testing/fakeAuth";
import type { AuthContextValue } from "@/auth/types";
import { Component as AuthPage } from "../AuthPage";

// Test support for the sign-in page: the page on a memory router, under a session and an
// email-code flow the test drives by hand. Only test files import this.

/** A promise the test settles when it wants to, to hold a request in flight. */
export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Where the app's pages would be: says which URL it was given. */
function AppPage() {
  const location = useLocation();
  return <h1>App at {location.pathname + location.search}</h1>;
}

interface RenderSignInPageOptions {
  route?: string;
  status?: AuthContextValue["status"];
}

/**
 * The sign-in page at `route` (default /auth), signed out unless `status` says otherwise. The flow
 * sends codes and accepts them; accepting one signs Alice in, as Clerk's flow activates the
 * session. Each method is a mock a test can re-program.
 */
export function renderSignInPage({ route = "/auth", status = "signedOut" }: RenderSignInPageOptions = {}) {
  const auth = createFakeAuth(status === "signedIn" ? { status, user: ALICE } : { status, user: null });
  const start: Mock<EmailCodeFlow["start"]> = vi.fn(() => Promise.resolve({ mode: "signin" as const }));
  const resend: Mock<EmailCodeFlow["resend"]> = vi.fn(() => Promise.resolve());
  const verify: Mock<EmailCodeFlow["verify"]> = vi.fn(() => {
    auth.signInAs(ALICE);
    return Promise.resolve({ status: "complete" as const });
  });
  const flow: EmailCodeFlow = { ready: true, start, resend, verify };

  const rendered = renderWithFakeAuth({
    auth,
    initialEntry: route,
    routes: [
      { path: "/", element: <h1>Home</h1> },
      {
        path: "/auth",
        element: (
          <EmailCodeFlowProvider value={flow}>
            <AuthPage />
          </EmailCodeFlowProvider>
        ),
      },
      { path: "/app/*", element: <AppPage /> },
    ],
  });
  return { ...rendered, auth, start, resend, verify };
}
