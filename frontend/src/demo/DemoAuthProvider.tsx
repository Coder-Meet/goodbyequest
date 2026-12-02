import { type ReactNode, useMemo, useState } from "react";
import { useStore } from "zustand";
import { AuthContextProvider } from "@/auth/AuthContext";
import { EmailCodeFlowProvider } from "@/auth/EmailCodeFlowContext";
import type { AuthContextValue } from "@/auth/types";
import { createDemoEmailCodeFlow } from "./demoEmailCodeFlow";
import { demoSession, demoTokenFor, sessionStatus, setDemoSession } from "./demoSession";

/**
 * Reads the session at call time, so a token getter captured before sign-out stops working after
 * it, and one captured for one account never sends another's token.
 */
const currentToken = () => {
  const state = demoSession.getState();
  return Promise.resolve(sessionStatus(state) === "signedIn" ? demoTokenFor(state.user) : null);
};

const signOut = () => {
  setDemoSession("signedOut");
  return Promise.resolve();
};

/**
 * Stands in for Clerk in demo builds and tests: the demo student, signed in until they sign out, or
 * whoever signs in next with the email-code flow. Like the Clerk provider, it also publishes its
 * email-code flow, so the sign-in page runs on the fake in demo builds and in `renderWithProviders`.
 */
export function DemoAuthProvider({ children }: { children: ReactNode }) {
  const status = useStore(demoSession, sessionStatus);
  const user = useStore(demoSession, (state) => state.user);
  const value = useMemo<AuthContextValue>(
    () => ({ status, user: status === "signedIn" ? user : null, getToken: currentToken, signOut }),
    [status, user],
  );
  // One flow per mounted app: whether a code was "sent" belongs to that app, not to the next test.
  const [flow] = useState(createDemoEmailCodeFlow);
  return (
    <AuthContextProvider value={value}>
      <EmailCodeFlowProvider value={flow}>{children}</EmailCodeFlowProvider>
    </AuthContextProvider>
  );
}
