import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useContext, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { notify } from "@/lib/notify";
import { resetUserStores } from "@/stores/createUserStore";
import { useSession } from "./AuthContext";
import { SignOutGuardContext } from "./signOutGuard";

export const SIGN_OUT_FAILED_MESSAGE = "Couldn’t sign you out. Please try again.";

export interface EndSessionOptions {
  /** Where to go once the session has ended. The history entry is replaced. */
  destination: string;
  /**
   * Also delete the user's saved UI state (drafts, view settings). False when the same person is
   * expected straight back, after an expired session: their stores are keyed by their user id,
   * so nobody else can read them.
   */
  forgetUser: boolean;
}

export interface EndSessionControl {
  /** Starts ending the session. Calls made while one is in flight are ignored. */
  endSession: (options: EndSessionOptions) => void;
  isPending: boolean;
  /** The last attempt failed. Cleared when the next one starts. */
  failed: boolean;
}

/**
 * Ends the session, then drops the cached server data (and, when asked, the user's stores) and
 * navigates. If ending the session fails, nothing is cleared, the student stays signed in where
 * they were, and a toast says so (SH-11). Shared by useSignOut and the session-expired dialog.
 */
export function useEndSession(): EndSessionControl {
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const setLeaving = useContext(SignOutGuardContext);
  const [isPending, setIsPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // State updates are asynchronous, so a ref is what stops a fast second click.
  const inFlight = useRef(false);

  const endSession = useCallback(
    (options: EndSessionOptions) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setIsPending(true);
      setFailed(false);
      setLeaving?.(true);
      // Read now: once the session has ended there is no user to read the id from.
      const userId = session.user?.id ?? null;

      const run = async () => {
        try {
          await session.signOut();
        } catch (error) {
          console.error("Sign-out failed", error);
          setLeaving?.(false);
          setFailed(true);
          notify.error(SIGN_OUT_FAILED_MESSAGE);
          return;
        } finally {
          inFlight.current = false;
          setIsPending(false);
        }
        queryClient.clear();
        if (options.forgetUser && userId !== null) resetUserStores(userId);
        navigate(options.destination, { replace: true });
      };
      void run();
    },
    [session, queryClient, navigate, setLeaving],
  );

  return { endSession, isPending, failed };
}
