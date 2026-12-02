import { useEffect, useRef, useState } from "react";
import type { ApiError } from "@/api/errors";
import { type Term, useSelectedTerm, useSelectTerm, useTerms } from "@/api/hooks/terms";
import { useSession } from "@/auth/AuthContext";
import { notify } from "@/lib/notify";
import { writeLegacyTerm } from "@/stores/legacyMigration";

export type TermGateState =
  | { status: "loading" }
  | { status: "error"; error: ApiError; retry: () => void }
  /** The server lists no active term. */
  | { status: "noTerms" }
  /** The resolved term differs from the one saved on the account, and is being saved. */
  | { status: "saving"; term: Term }
  | { status: "ready"; term: Term; terms: readonly Term[] };

/** The startup decision for one user: whether saving the resolved term has finished. */
interface Startup {
  userId: string | null;
  settled: boolean;
}

/**
 * The term gate's logic (FRONTEND-MAP 5.8; G-12, G-13).
 *
 * 1. Waits for GET /api/terms. On failure: the error, with Retry.
 * 2. Uses the resolved term (`useSelectedTerm`: stored if active, else the server's current term
 *    if active, else the default, else the first).
 * 3. If that differs from the term saved on the account, saves it with exactly one
 *    POST /api/terms/select, so the AI advisor uses the same term as the pages (BUG-68), and tells
 *    the user. Pages wait until the save has finished, so none of them fetches for one term and is
 *    then invalidated for another. A failed save is reported and not retried.
 *
 * The decision is made once per user when the terms first arrive, never again on later changes:
 * a term switch from the shell or Settings goes through its own `useSelectTerm`, and the gate
 * must not answer the intermediate states of that switch with a save of its own.
 *
 * 4. Copies the term in use, and every later switch, into the old app's key (`writeLegacyTerm`),
 *    so a rollback to the previous deployment opens on the same term.
 */
export function useTermGate(): TermGateState {
  const userId = useSession().user?.id ?? null;
  const terms = useTerms();
  const selected = useSelectedTerm();
  const { mutate: saveTerm } = useSelectTerm();
  // A ref, not state, guards the save: an effect that runs twice in a row (React's StrictMode)
  // sees the ref change at once, while a state update would not be visible yet.
  const decidedFor = useRef<{ userId: string | null } | null>(null);
  const [startup, setStartup] = useState<Startup | null>(null);

  const serverTermCode = terms.data?.currentTermCode;
  const selectedCode = selected?.code;
  const selectedLabel = selected?.label;

  useEffect(() => {
    if (selectedCode !== undefined) writeLegacyTerm(selectedCode);
  }, [selectedCode]);

  useEffect(() => {
    if (selectedCode === undefined || selectedLabel === undefined || serverTermCode === undefined) return;
    if (decidedFor.current?.userId === userId) return;
    decidedFor.current = { userId };

    if (selectedCode === serverTermCode) {
      setStartup({ userId, settled: true });
      return;
    }
    setStartup({ userId, settled: false });
    saveTerm(selectedCode, {
      onSuccess: () => notify.info(`Your term was set to ${selectedLabel}`),
      onError: (error) => {
        console.warn("Saving the resolved term failed", error);
        notify.warning(`Couldn’t save ${selectedLabel} to your account. The AI advisor may answer for a different term.`);
      },
      onSettled: () => setStartup({ userId, settled: true }),
    });
  }, [selectedCode, selectedLabel, serverTermCode, userId, saveTerm]);

  if (terms.data === undefined) {
    // A Retry puts the query back to "pending" (TanStack clears the error when a fetch starts with
    // no data), so progress replaces the error while it is in flight.
    if (terms.status === "error") {
      return { status: "error", error: terms.error, retry: () => void terms.refetch() };
    }
    return { status: "loading" };
  }
  if (selected === null) return { status: "noTerms" };

  // Before the effect has run for this user, the save it is about to start already holds the pages.
  const saving = startup !== null && startup.userId === userId ? !startup.settled : selected.code !== serverTermCode;
  return saving ? { status: "saving", term: selected } : { status: "ready", term: selected, terms: terms.data.terms };
}
