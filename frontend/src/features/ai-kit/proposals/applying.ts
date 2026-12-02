import { useCallback, useSyncExternalStore } from "react";
import type { ApiError } from "@/api";
import type { ProposalFailure } from "@/domain";

/**
 * Each card's apply, by overlay key, for this tab only: whether one is on its way, and what the last
 * one said when it changed nothing. It lives outside the card, so a student who leaves the page while
 * Apply runs and comes back gets a card that still says "Applying…" (never Apply again, which would
 * send the same changes twice), and then the reason if it failed meanwhile. The card takes the reason
 * into its own state as soon as it shows it, so nothing is kept for a card that is never drawn
 * again. Kept in memory: a reload ends the request, and the reason was about that moment.
 */

/**
 * What the card says after an apply that left it as it was: the request failed as a whole, the
 * server refused every change, or the server took the changes but what came of them cannot be read.
 */
export type ApplyProblem =
  | { kind: "request"; error: ApiError; scheduleName: string }
  /**
   * Sent, and taken by the server, but what came of it is unknown: neither its answer nor the
   * schedule could be read, or the schedule read shows none of the changes and some other change.
   */
  | { kind: "unconfirmed"; scheduleId: number; scheduleName: string; changeCount: number }
  /** The server answered and refused every change it was sent (PC-14; map 7.3). */
  | { kind: "refused"; scheduleName: string; failures: ReadonlyMap<number, ProposalFailure> }
  /** Sending one refused change of a partly applied card again ("Try P2 again", m.5) failed as a whole. */
  | { kind: "retry"; row: number; error: ApiError; scheduleName: string }
  /** Sending one refused change again was taken by the server, but its answer and the schedule could not be read. */
  | { kind: "retryUnconfirmed"; row: number; scheduleName: string };

interface ApplyRun {
  applying: boolean;
  /** The one row being sent again, or null when the card's changes are sent together. */
  row: number | null;
  problem: ApplyProblem | null;
}

const IDLE: ApplyRun = { applying: false, row: null, problem: null };
const runs = new Map<string, ApplyRun>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function write(overlayKey: string, run: ApplyRun): void {
  if (run.applying || run.problem !== null) runs.set(overlayKey, run);
  else runs.delete(overlayKey);
  listeners.forEach((listener) => listener());
}

/**
 * Marks the card's apply as running, at once, so a second click handled before React re-renders
 * sends nothing: null when one is already running. `row` is the one row a retry sends again. The
 * returned function ends the run with what the card should say about it (null when there is
 * nothing to say).
 */
export function startApplying(overlayKey: string, row: number | null = null): ((problem: ApplyProblem | null) => void) | null {
  if (runs.get(overlayKey)?.applying === true) return null;
  write(overlayKey, { applying: true, row, problem: null });
  return (problem) => write(overlayKey, { applying: false, row: null, problem });
}

/** Hands over what the last apply said, and forgets it here; null when there is nothing. */
export function takeApplyProblem(overlayKey: string): ApplyProblem | null {
  const run = runs.get(overlayKey);
  if (run === undefined || run.problem === null) return null;
  write(overlayKey, { ...run, problem: null });
  return run.problem;
}

export function useApplyRun(overlayKey: string): ApplyRun {
  const read = useCallback(() => runs.get(overlayKey) ?? IDLE, [overlayKey]);
  return useSyncExternalStore(subscribe, read);
}
