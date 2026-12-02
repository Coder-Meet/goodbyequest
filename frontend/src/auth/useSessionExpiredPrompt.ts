import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useSession } from "./AuthContext";
import { signInPathFor } from "./returnTo";
import { onSessionExpired } from "./sessionExpiry";
import { useEndSession } from "./useEndSession";

export interface SessionExpiredPrompt {
  open: boolean;
  /** Signs out and goes to /auth with the current page as the destination. */
  signInAgain: () => void;
  isPending: boolean;
  /**
   * Signing out failed. Without a sign-out there is no way on to /auth, so the dialog also offers
   * a reload, after which Clerk asks its server again whether the session is still valid.
   */
  signOutFailed: boolean;
}

/**
 * State behind the session-expired dialog (G-09). However many requests fail, there is one
 * dialog; it shows only while someone is signed in. Signing in again keeps the student's saved
 * drafts and settings, since the same person is expected back, but drops cached server data.
 */
export function useSessionExpiredPrompt(): SessionExpiredPrompt {
  const { status } = useSession();
  const location = useLocation();
  const { endSession, isPending, failed } = useEndSession();
  const [expired, setExpired] = useState(false);

  useEffect(() => onSessionExpired(() => setExpired(true)), []);

  const signInAgain = useCallback(
    () => endSession({ destination: signInPathFor(location), forgetUser: false }),
    [endSession, location],
  );

  return { open: expired && status === "signedIn", signInAgain, isPending, signOutFailed: failed };
}
