import { ClerkProvider, useAuth, useUser } from "@clerk/react";
import type { ClerkOptionsNavigation } from "@clerk/react/types";
import { type ReactNode, useMemo } from "react";
import { AuthContextProvider } from "../AuthContext";
import { EmailCodeFlowProvider } from "../EmailCodeFlowContext";
import type { AuthProviderComponent } from "../types";
import { toAuthContextValue } from "./clerkSession";
import { useClerkEmailCodeFlow } from "./useClerkEmailCodeFlow";

/** The router's navigate functions, so Clerk's own redirects stay inside the single-page app. */
export interface ClerkRouterNavigation {
  push: (to: string) => void;
  replace: (to: string) => void;
}

function ClerkSessionBridge({ children }: { children: ReactNode }) {
  // A pending session (one Clerk still wants a task finished for) is not usable here, so it
  // counts as signed out. That ends the old `|| sessionId` checks and their redirect loop (BUG-22).
  const { isLoaded, isSignedIn, getToken, signOut } = useAuth({ treatPendingAsSignedOut: true });
  const { user } = useUser();
  const value = useMemo(
    () => toAuthContextValue({ isLoaded, isSignedIn, user, getToken, signOut }),
    [isLoaded, isSignedIn, user, getToken, signOut],
  );
  const flow = useClerkEmailCodeFlow();

  return (
    <AuthContextProvider value={value}>
      <EmailCodeFlowProvider value={flow}>{children}</EmailCodeFlowProvider>
    </AuthContextProvider>
  );
}

/**
 * Builds the auth provider for a live build: Clerk, adapted to the app's session interface and
 * email-code flow. This folder is the only code that imports Clerk.
 */
export function createClerkAuthProvider(publishableKey: string, navigation?: ClerkRouterNavigation): AuthProviderComponent {
  // Without the router's functions Clerk falls back to full page loads, which still work.
  const routerProps: ClerkOptionsNavigation =
    navigation === undefined ? {} : { routerPush: navigation.push, routerReplace: navigation.replace };

  return function ClerkAuthProvider({ children }) {
    return (
      <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/" {...routerProps}>
        <ClerkSessionBridge>{children}</ClerkSessionBridge>
      </ClerkProvider>
    );
  };
}
