import { useCallback, useEffect, useMemo, useState } from "react";
import { useEnsureDefaultSchedule, useSchedules } from "@/api";
import type { ProposalFailure, Schedule, ScheduleProposal } from "@/domain";
import { notify } from "@/lib/notify";
import { pluralize } from "@/lib/format";
import { type AppliedOutcome, type AppliedRecord, type ProposalCardRecord, updateProposalCard, useProposalCardRecord } from "../overlay/messageOverlayStore";
import { type ApplyProblem, startApplying, takeApplyProblem, useApplyRun } from "./applying";
import { rowsBringingConflicts } from "./conflicts";
import { duplicatesOf, type Duplicate, type Fit, fitOf } from "./fit";
import { type RequestFailure, retryFailure, retryUnconfirmed, undoFailure } from "./proposalCopy";
import { type ProposalRow, rowsOf, skipReasonOf } from "./rows";
import { undoPlanOf } from "./undo";
import { type ApplyAttempt, useApplyProposals } from "./useApplyProposals";

/**
 * Where the card applies its changes (PC-02):
 * - `choose` (chat): the student picks one of the term's schedules; it starts on the schedule the
 *   card was made for, else the first in the list, and the choice is kept with the message;
 * - `fixed` (Schedule AI): the schedule the panel is about.
 */
export type ProposalTarget = { kind: "choose"; defaultScheduleId: number | null } | { kind: "fixed"; scheduleId: number };

export interface ProposalCardOptions {
  /** Where the card keeps its state (`overlayKeys`): removed rows, dismissal, target, applied result. */
  overlayKey: string;
  proposals: readonly ScheduleProposal[];
  /** The selected term: its schedules are the targets, and its label names them. */
  term: { code: string; label: string };
  target: ProposalTarget;
  /** When the reply holding the proposals was written; its seat counts are that old (BUG-45). */
  proposedAt?: Date | null;
  onOpenSchedule?: (scheduleId: number) => void;
}

export type SchedulesState =
  { status: "loading" } | { status: "error"; retry: () => void } | { status: "none" } | { status: "ready"; list: readonly Schedule[] };

/** `retrying`: one refused change of a partly applied card is being sent again (m.5 "Try P2 again"). */
type Phase = "idle" | "applying" | "retrying" | "undoing";

function schedulesState(data: Schedule[] | undefined, isError: boolean, retry: () => void): SchedulesState {
  if (data !== undefined) return data.length === 0 ? { status: "none" } : { status: "ready", list: data };
  return isError ? { status: "error", retry } : { status: "loading" };
}

function resolveTarget(schedules: SchedulesState, target: ProposalTarget, record: ProposalCardRecord): Schedule | null {
  if (schedules.status !== "ready") return null;
  const wanted = target.kind === "fixed" ? target.scheduleId : (record.targetScheduleId ?? target.defaultScheduleId);
  const found = schedules.list.find((schedule) => schedule.id === wanted);
  if (found !== undefined || target.kind === "fixed") return found ?? null;
  return schedules.list[0] ?? null;
}

/** What a failed or unconfirmed "Try P2 again" said, with the row it was about. */
function retryProblemOf(problem: ApplyProblem | null, rows: readonly ProposalRow[]): { row: number; failure: RequestFailure } | null {
  if (problem?.kind !== "retry" && problem?.kind !== "retryUnconfirmed") return null;
  const row = rows.find((candidate) => candidate.index === problem.row);
  if (row === undefined) return null;
  return { row: row.index, failure: problem.kind === "retry" ? retryFailure(row, problem.error, problem.scheduleName) : retryUnconfirmed(row, problem.scheduleName) };
}

const appliedIn = (record: AppliedRecord, index: number) => record.outcomes.some((outcome) => outcome.row === index && outcome.outcome === "applied");

/**
 * The applied record once one refused change was sent again: that row's new outcome in place of
 * its refusal, and the overlaps it brought with the schedule as it now stands. The time moves only
 * when the schedule changed.
 */
function withRetried(record: AppliedRecord, index: number, attempt: Extract<ApplyAttempt, { kind: "answered" }>): AppliedRecord {
  // An answer with no verdict for the change cannot be read as success (PC-14).
  const outcome: AppliedOutcome = attempt.outcomes.find((candidate) => candidate.row === index) ?? { row: index, outcome: "failed", failure: "other" };
  return {
    ...record,
    at: outcome.outcome === "applied" ? Date.now() : record.at,
    outcomes: record.outcomes.map((previous) => (previous.row === index ? outcome : previous)),
    overlaps: [...record.overlaps.filter((overlap) => overlap.row !== index), ...attempt.overlaps],
  };
}

/**
 * The applied rows Undo takes back out (spec m.5): the ones that brought a new conflict when there
 * are any ("Undo P2" leaves P1 in place; see `rowsBringingConflicts`), otherwise all of them.
 */
function rowsToUndo(rows: readonly ProposalRow[], record: AppliedRecord | null): ProposalRow[] {
  if (record === null) return [];
  const applied = rows.filter((row) => appliedIn(record, row.index));
  const clashing = rowsBringingConflicts(record.overlaps);
  return clashing.size > 0 ? applied.filter((row) => clashing.has(row.index)) : applied;
}

/** The card's state and actions; the card itself only draws them (map 3.6, PC-01 to PC-17). */
export function useProposalCard({ overlayKey, proposals, term, target, onOpenSchedule }: ProposalCardOptions) {
  const record = useProposalCardRecord(overlayKey);
  const schedulesQuery = useSchedules(term.code);
  const ensureSchedule = useEnsureDefaultSchedule(term.code);
  const applier = useApplyProposals();
  // An apply this card started before it was last unmounted is still this card's apply.
  const run = useApplyRun(overlayKey);
  const [undoing, setUndoing] = useState(false);
  const phase: Phase = run.applying ? (run.row === null ? "applying" : "retrying") : undoing ? "undoing" : "idle";
  const [expanded, setExpanded] = useState<number | null>(null);
  // What the last apply said when it changed nothing, also when it ended while the card was away.
  const [taken, setTaken] = useState<ApplyProblem | null>(null);
  useEffect(() => {
    const problem = takeApplyProblem(overlayKey);
    if (problem !== null) setTaken(problem);
  }, [overlayKey, run.problem]);
  const problem = run.problem ?? taken;
  // The target as it was before the last apply: what Undo puts back. Kept in memory only, so after a
  // reload the card offers no undo it could no longer do exactly.
  const [before, setBefore] = useState<Schedule | null>(null);
  const [undoProblem, setUndoProblem] = useState<RequestFailure | null>(null);

  const rows = useMemo(() => rowsOf(proposals, record.removed), [proposals, record.removed]);
  const { refetch } = schedulesQuery;
  const retrySchedules = useCallback(() => void refetch(), [refetch]);
  const schedules = schedulesState(schedulesQuery.data, schedulesQuery.isError, retrySchedules);
  const targetSchedule = resolveTarget(schedules, target, record);

  // Keep the schedule the card started on, so a later reload does not move it to whichever is first (BUG-45).
  const targetId = targetSchedule?.id ?? null;
  useEffect(() => {
    if (target.kind !== "choose" || targetId === null || record.targetScheduleId !== null) return;
    updateProposalCard(overlayKey, (card) => (card.targetScheduleId === null ? { ...card, targetScheduleId: targetId } : card));
  }, [overlayKey, record.targetScheduleId, target.kind, targetId]);

  const applicable = rows.filter((row) => skipReasonOf(row.proposal) === null);
  const skipped = rows.filter((row) => skipReasonOf(row.proposal) !== null);
  const fits = useMemo(
    () => new Map<number, Fit | null>(targetSchedule === null ? [] : rows.map((row) => [row.index, fitOf(row, targetSchedule, rows)])),
    [rows, targetSchedule],
  );
  const duplicates: Duplicate[] = useMemo(() => (targetSchedule === null ? [] : duplicatesOf(rows, targetSchedule)), [rows, targetSchedule]);

  const undoRows = rowsToUndo(rows, record.applied);
  const undoPlan = before === null || record.applied === null ? null : undoPlanOf(undoRows, record.applied.outcomes, before);

  const hide = (card: ProposalCardRecord, removed: number[]): ProposalCardRecord => ({
    ...card,
    removed,
    dismissed: card.dismissed || rowsOf(proposals, removed).length === 0,
  });

  const removeRow = (index: number) => {
    if (phase !== "idle") return;
    if (expanded === index) setExpanded(null);
    updateProposalCard(overlayKey, (card) => hide(card, card.removed.includes(index) ? card.removed : [...card.removed, index]));
  };

  const dismiss = () => {
    if (phase !== "idle") return;
    updateProposalCard(overlayKey, (card) => ({ ...card, dismissed: true }));
  };

  const forgetProblem = () => {
    takeApplyProblem(overlayKey);
    setTaken(null);
  };

  const chooseTarget = (scheduleId: number) => {
    // The reasons were about the schedule the card just left.
    forgetProblem();
    updateProposalCard(overlayKey, (card) => ({ ...card, targetScheduleId: scheduleId }));
  };

  const createSchedule = () => {
    ensureSchedule.mutate({ name: term.label }, { onSuccess: (schedule) => chooseTarget(schedule.id) });
  };

  /** Sends the changes and keeps what came of them; returns what to say when nothing changed. */
  const send = async (chosen: Schedule): Promise<ApplyProblem | null> => {
    const attempt = await applier.apply(chosen.id, rows);
    if (attempt.kind === "failed") return { kind: "request", error: attempt.error, scheduleName: chosen.name };
    const unconfirmed: ApplyProblem = { kind: "unconfirmed", scheduleId: chosen.id, scheduleName: chosen.name, changeCount: applicable.length };
    if (attempt.kind === "unconfirmed") return unconfirmed;
    const sent = attempt.outcomes.filter((outcome) => outcome.outcome !== "notApplicable");
    const appliedCount = sent.filter((outcome) => outcome.outcome === "applied").length;
    if (appliedCount === 0) {
      // Nothing reads as applied, but the schedule changed in some other way: never say it is unchanged.
      if (!attempt.certain) return unconfirmed;
      const failures = new Map<number, ProposalFailure>(sent.map((outcome) => [outcome.row, outcome.failure ?? "other"]));
      return { kind: "refused", scheduleName: chosen.name, failures };
    }
    const applied: AppliedRecord = { at: Date.now(), scheduleId: chosen.id, scheduleName: chosen.name, outcomes: attempt.outcomes, overlaps: attempt.overlaps };
    updateProposalCard(overlayKey, (card) => ({ ...card, targetScheduleId: chosen.id, applied }));
    // Undo puts back the schedule as it was, so it is offered only for outcomes known for certain.
    setBefore(attempt.certain ? chosen : null);
    setUndoProblem(null);
    if (appliedCount === sent.length) {
      // The sentence names the schedule; the action does not, so a long name never squeezes it.
      notify.success(`Applied ${appliedCount} ${pluralize(appliedCount, "change")} to ${chosen.name}`, {
        action: onOpenSchedule === undefined ? undefined : { label: "Open schedule", onClick: () => onOpenSchedule(chosen.id) },
      });
    }
    return null;
  };

  const apply = async () => {
    if (phase !== "idle" || targetSchedule === null || applicable.length === 0) return;
    // Taken at once, before React re-renders, so a second click in the same moment sends nothing.
    const finish = startApplying(overlayKey);
    if (finish === null) return;
    setTaken(null);
    let problem: ApplyProblem | null = null;
    try {
      problem = await send(targetSchedule);
    } finally {
      finish(problem);
    }
  };

  /**
   * Sends one change the server refused but may take on a second try (m.5 "Try P2 again"), alone,
   * to the schedule the card applied to, as that schedule now stands. Its outcome replaces the
   * refusal: applied, refused again (with the new reason), or failed as a whole (said under the row).
   */
  const retryRow = async (index: number) => {
    const applied = record.applied;
    const row = rows.find((candidate) => candidate.index === index);
    if (phase !== "idle" || applied === null || row === undefined) return;
    const finish = startApplying(overlayKey, index);
    if (finish === null) return;
    setTaken(null);
    let problem: ApplyProblem | null = null;
    try {
      const attempt = await applier.apply(applied.scheduleId, [row]);
      if (attempt.kind === "failed") {
        problem = { kind: "retry", row: index, error: attempt.error, scheduleName: applied.scheduleName };
      } else if (attempt.kind === "unconfirmed") {
        problem = { kind: "retryUnconfirmed", row: index, scheduleName: applied.scheduleName };
      } else {
        updateProposalCard(overlayKey, (card) => (card.applied === null ? card : { ...card, applied: withRetried(card.applied, index, attempt) }));
        // The retried change's outcome is not sure enough to undo, so neither is the card's.
        if (!attempt.certain) setBefore(null);
      }
    } finally {
      finish(problem);
    }
  };

  const undo = async () => {
    const applied = record.applied;
    if (phase !== "idle" || applied === null || undoPlan === null) return;
    const takenBack = new Set(undoRows.map((row) => row.index));
    const gone = new Set(undoRows.flatMap((row) => (row.proposal.section === null ? [] : [row.proposal.section.classNumber])));
    // A retry's failure was about the card as it stood before the undo.
    forgetProblem();
    setUndoing(true);
    setUndoProblem(null);
    const attempt = await applier.undo(applied.scheduleId, undoPlan);
    setUndoing(false);
    if (attempt.kind !== "undone") {
      const failure = undoFailure(attempt, applied.scheduleName);
      setUndoProblem(failure);
      if (!failure.canRetry) setBefore(null);
      return;
    }
    if (applied.outcomes.every((outcome) => outcome.outcome !== "applied" || takenBack.has(outcome.row))) {
      // Everything is back as it was: the card offers the changes again.
      setBefore(null);
      updateProposalCard(overlayKey, (card) => ({ ...card, applied: null }));
      return;
    }
    // Only the changes that brought a conflict went back out; they leave the card, the rest stay applied.
    updateProposalCard(overlayKey, (card) =>
      card.applied === null
        ? card
        : {
            ...card,
            removed: [...card.removed, ...takenBack],
            applied: {
              ...card.applied,
              outcomes: card.applied.outcomes.filter((outcome) => !takenBack.has(outcome.row)),
              // A note on a row that stays goes too when the section it named left with the undo.
              overlaps: card.applied.overlaps.filter((overlap) => !overlap.between.some((classNumber) => gone.has(classNumber))),
            },
          },
    );
  };

  return {
    record,
    rows,
    applicable,
    skipped,
    schedules,
    targetSchedule,
    fits,
    duplicates,
    phase,
    expanded,
    toggleExpanded: (index: number) => setExpanded((open) => (open === index ? null : index)),
    requestProblem: problem?.kind === "request" ? problem : null,
    refusal: problem?.kind === "refused" ? problem : null,
    unconfirmed: problem?.kind === "unconfirmed" ? problem : null,
    retryingRow: phase === "retrying" ? run.row : null,
    retryProblem: retryProblemOf(problem, rows),
    undoRows,
    canUndo: undoPlan !== null,
    undoProblem,
    creatingSchedule: ensureSchedule.isPending,
    removeRow,
    dismiss,
    chooseTarget,
    createSchedule,
    apply: () => void apply(),
    retryRow: (index: number) => void retryRow(index),
    undo: () => void undo(),
  };
}

export type ProposalCardModel = ReturnType<typeof useProposalCard>;
