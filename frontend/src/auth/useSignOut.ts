import { useCallback } from "react";
import { routes } from "@/app/routes";
import { useEndSession } from "./useEndSession";

export interface SignOutControl {
  /** Starts signing out. Calls made while one is in flight are ignored. */
  signOut: () => void;
  isPending: boolean;
}

/**
 * The one way to sign out (SH-10, SH-11, BUG-61): end the session, then drop everything that
 * belonged to the user (cached server data and every per-user store) and go to the landing page.
 * If ending the session fails, nothing is cleared and the user stays signed in.
 */
export function useSignOut(): SignOutControl {
  const { endSession, isPending } = useEndSession();
  const signOut = useCallback(() => endSession({ destination: routes.landing(), forgetUser: true }), [endSession]);
  return { signOut, isPending };
}
