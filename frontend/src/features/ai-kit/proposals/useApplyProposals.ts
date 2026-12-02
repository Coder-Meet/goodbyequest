import { useCallback } from "react";
import { type ApiError, useApplyChanges } from "@/api";
import type { Schedule, ScheduleProposal } from "@/domain";
import { asApiError } from "../asApiError";
import type { AppliedOutcome, OverlapNote } from "../overlay/messageOverlayStore";
import { overlapsAfter } from "./conflicts";
import type { ProposalRow } from "./rows";

export type ApplyAttempt =
  /**
   * The server answered. Each row has its own outcome: success is per change, never the HTTP status
   * (PC-14). `certain` is false when the outcomes were read from the schedule and it changed in some
   * other way too: they stand, but are not sure enough to undo.
   */
  | { kind: "answered"; outcomes: AppliedOutcome[]; schedule: Schedule | null; overlaps: OverlapNote[]; certain: boolean }
  /**
   * The server took the changes, but neither its answer nor the schedule could be read (a backend
   * change both share): what changed is unknown here, never "nothing".
   */
  | { kind: "unconfirmed" }
  /** The request failed as a whole (a timeout, a refusal): nothing to read per change. */
  | { kind: "failed"; error: ApiError };

export type UndoAttempt =
  | { kind: "undone" }
  /** The server refused every change of the undo: the schedule still has the applied changes. */
  | { kind: "refused" }
  /** Some changes of the undo went through and some did not. */
  | { kind: "partial" }
  /**
   * The server took the undo, but what came of it is unknown: neither its answer nor the schedule
   * could be read, or the schedule read changed in some other way too.
   */
  | { kind: "unconfirmed" }
  | { kind: "failed"; error: ApiError };

export interface UseApplyProposals {
  /** Sends the rows that can be sent; rows that cannot come back as `notApplicable`. Never throws. */
  apply: (scheduleId: number, rows: readonly ProposalRow[]) => Promise<ApplyAttempt>;
  /** Sends changes that take an apply back out (see `undoPlanOf`). */
  undo: (scheduleId: number, changes: readonly ScheduleProposal[]) => Promise<UndoAttempt>;
  isPending: boolean;
}

/**
 * Applies proposals to a schedule (map 3.6; PC-12 to PC-15): one request with every change the card
 * can send, through the data layer's `useApplyChanges`, which puts the schedule from the answer in
 * the cache so the Schedule page shows it without a reload. The outcome is read per change, and an
 * error is returned rather than thrown, so the card shows it in place and no toast doubles it.
 */
export function useApplyProposals(): UseApplyProposals {
  const mutation = useApplyChanges();
  const { mutateAsync } = mutation;

  const apply = useCallback(
    async (scheduleId: number, rows: readonly ProposalRow[]): Promise<ApplyAttempt> => {
      try {
        const outcome = await mutateAsync({ scheduleId, proposals: rows.map((row) => row.proposal) });
        if (outcome.kind === "unconfirmed") return outcome;
        const { results, schedule, certain } = outcome;
        const outcomes = results.flatMap((result, position): AppliedOutcome[] => {
          const row = rows[position];
          if (row === undefined) return [];
          return [{ row: row.index, outcome: result.outcome, failure: result.outcome === "failed" ? result.failure : null }];
        });
        return { kind: "answered", outcomes, schedule, overlaps: schedule === null ? [] : overlapsAfter(rows, outcomes, schedule), certain };
      } catch (error) {
        return { kind: "failed", error: asApiError(error) };
      }
    },
    [mutateAsync],
  );

  const undo = useCallback(
    async (scheduleId: number, changes: readonly ScheduleProposal[]): Promise<UndoAttempt> => {
      try {
        const outcome = await mutateAsync({ scheduleId, proposals: changes });
        // Read from a schedule that also changed in some other way: where the undo leaves it is unknown.
        if (outcome.kind === "unconfirmed" || !outcome.certain) return { kind: "unconfirmed" };
        const { results } = outcome;
        const undone = results.filter((result) => result.outcome === "applied").length;
        if (undone === results.length) return { kind: "undone" };
        return undone === 0 ? { kind: "refused" } : { kind: "partial" };
      } catch (error) {
        return { kind: "failed", error: asApiError(error) };
      }
    },
    [mutateAsync],
  );

  return { apply, undo, isPending: mutation.isPending };
}
