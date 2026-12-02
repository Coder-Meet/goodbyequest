import { type ReactNode, useId } from "react";
import { AddIcon, WarningIcon } from "@/components/common/icons";
import { StatusBadge, StatusMark } from "@/components/common/StatusBadge";
import { Stepper } from "@/components/states/Stepper";
import { Button, wrappingLinkClassName } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { pluralize } from "@/lib/format";
import type { AppliedRecord } from "../overlay/messageOverlayStore";
import { AiText } from "../text/AiText";
import { smallLine } from "../text/smallLine";
import { conflictNumbers, newConflictCount } from "./conflicts";
import { fullReplacedLabel, pendingConflictCount } from "./fit";
import {
  appliedSummary,
  applyLabel,
  clashNote,
  duplicateSentence,
  leftOutNote,
  mayPassOnRetry,
  noneApplied,
  noScheduleSentence,
  requestFailure,
  seatsAge,
  unconfirmedSentence,
  undoLabel,
} from "./proposalCopy";
import { DoneRow, FailedRow, PendingRow, SkippedRow } from "./ProposalRows";
import { skipReasonOf } from "./rows";
import { useAppliedWhen } from "./useAppliedWhen";
import { type CardFocus, useCardFocus } from "./useCardFocus";
import { type ProposalCardModel, type ProposalCardOptions, type SchedulesState, useProposalCard } from "./useProposalCard";

export interface ProposalCardProps extends ProposalCardOptions {
  /** Puts a request in the composer ("Ask for another tutorial", m.5). */
  onAskAgain?: (request: string) => void;
  className?: string;
}

// Focus lands on the group when the control that had it goes (`useCardFocus`); the ring sits inside.
/** A schedule name may be one unbroken 60-character word: the card breaks it rather than grow past the conversation. */
const cardFrame = "border border-border bg-card [overflow-wrap:anywhere] focus-visible:outline-offset-[-2px]";
const headFrame = "flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 py-1";

/**
 * The AI's proposed schedule changes (map 3.6; PC-01 to PC-17; spec e Proposal card, m.2, m.5,
 * m.10). Chat lets the student pick the schedule; Schedule AI applies to the schedule it is about.
 * The card's state is kept with the message, so removed rows, a dismissal and an applied result
 * survive a reload. It renders nothing once dismissed.
 */
export function ProposalCard(props: ProposalCardProps) {
  const card = useProposalCard(props);
  const focus = useCardFocus();
  if (props.proposals.length === 0 || card.record.dismissed) return null;
  const applied = card.record.applied;
  return applied === null ? <ProposingCard card={card} focus={focus} {...props} /> : <AppliedCard card={card} focus={focus} applied={applied} {...props} />;
}

type ViewProps = ProposalCardProps & { card: ProposalCardModel; focus: CardFocus };

function TargetPicker({ schedules, card, termLabel }: { schedules: SchedulesState; card: ProposalCardModel; termLabel: string }) {
  switch (schedules.status) {
    case "loading":
      return (
        <p role="status" className="inline-flex min-h-9 items-center gap-2 text-small text-muted-foreground">
          <Stepper />
          Loading schedules…
        </p>
      );
    case "error":
      return (
        <p className="inline-flex min-h-9 flex-wrap items-center gap-x-2 text-small">
          <StatusMark tone="full" />
          Your schedules didn’t load.
          <Button type="button" variant="link" onClick={schedules.retry}>
            Retry
          </Button>
        </p>
      );
    case "none":
      return <p className="text-small text-muted-foreground">No {termLabel} schedule yet</p>;
    case "ready": {
      const target = card.targetSchedule;
      if (schedules.list.length === 1 || target === null) {
        return (
          <p className="text-small">
            <span className="text-muted-foreground">to</span> {target?.name ?? schedules.list[0]?.name}
          </p>
        );
      }
      return (
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-small text-muted-foreground">to</span>
          <Select value={String(target.id)} onValueChange={(value) => card.chooseTarget(Number(value))} disabled={card.phase !== "idle"}>
            <SelectTrigger variant="bare" aria-label={`Schedule to change, ${termLabel}`} className="max-w-[240px] text-ui">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectGroup>
                <SelectLabel>{termLabel} schedules</SelectLabel>
                {schedules.list.map((schedule) => (
                  <SelectItem key={schedule.id} value={String(schedule.id)}>
                    {schedule.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      );
    }
  }
}

function disabledReason(card: ProposalCardModel, fixed: boolean): string | null {
  switch (card.schedules.status) {
    case "loading":
      return "Waiting for your schedules";
    case "error":
      return "Your schedules didn’t load";
    case "none":
      return "Create a schedule first";
    case "ready":
      if (card.targetSchedule === null) return fixed ? "That schedule no longer exists" : "Choose a schedule";
      return card.applicable.length === 0 ? "Nothing here can be applied" : null;
  }
}

function ProposingCard({ card, focus, term, target, proposedAt = null, onAskAgain, onOpenSchedule, className }: ViewProps) {
  const reasonId = useId();
  const seatsWhen = seatsAge(proposedAt, Date.now());
  const fixed = target.kind === "fixed";
  const targetSchedule = card.targetSchedule;
  const scheduleName = targetSchedule?.name ?? "your schedule";
  const applying = card.phase === "applying";
  const clashing = card.rows.filter((row) => card.fits.get(row.index)?.kind === "clashes");
  const reason = disabledReason(card, fixed);
  const problem = card.requestProblem;
  const failure = problem === null ? null : requestFailure(card.applicable, problem.error, problem.scheduleName);
  const refusal = card.refusal;
  const alert = failure?.sentence ?? (refusal === null ? null : noneApplied(refusal.scheduleName));
  const unconfirmed = card.unconfirmed;
  // Every change refused only because the server could not save it: sending them again is the remedy (m.5).
  const refusalMayPass = refusal !== null && [...refusal.failures.values()].every(mayPassOnRetry);
  const label = (failure?.canRetry === true || refusalMayPass) && reason === null ? "Try again" : applyLabel(card.applicable, card.skipped.length > 0, applying);
  const notes = [
    ...(card.skipped.length > 0 ? [leftOutNote(card.skipped)] : []),
    ...(clashing.length > 0 && card.targetSchedule !== null
      ? [clashNote(clashing, pendingConflictCount(card.fits.values()), scheduleName, card.targetSchedule.conflicts.length)]
      : []),
  ];
  return (
    <div
      ref={focus.ref}
      tabIndex={-1}
      role="group"
      aria-label="Proposed changes"
      aria-busy={card.schedules.status === "loading" || applying}
      className={cn(cardFrame, className)}
    >
      <div className={headFrame}>
        <p className="text-small">
          <b className="font-semibold">Proposed changes ({card.rows.length})</b>
          {fixed && card.targetSchedule !== null && <span className="text-muted-foreground"> · to {card.targetSchedule.name}</span>}
        </p>
        {!fixed && <TargetPicker schedules={card.schedules} card={card} termLabel={term.label} />}
      </div>
      {card.schedules.status === "none" && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3.5 py-2.5">
          <p className="min-w-0 flex-[1_1_260px] text-small">{noScheduleSentence(term.label, card.rows.length)}</p>
          <Button type="button" variant="secondary" size="sm" onClick={card.createSchedule} pending={card.creatingSchedule}>
            {!card.creatingSchedule && <AddIcon size={16} />}
            {card.creatingSchedule ? "Creating…" : "Create a schedule"}
          </Button>
        </div>
      )}
      {card.duplicates.map((duplicate) => (
        <p key={duplicate.courseId} className="flex items-start gap-2 border-b border-border px-3 py-2.5 text-dense">
          <WarningIcon size={16} className="mt-px text-warning-mark" />
          <span>
            <AiText text={duplicateSentence(duplicate, scheduleName)} />
          </span>
        </p>
      ))}
      <ul aria-label="Changes">
        {card.rows.map((row) => {
          const skip = skipReasonOf(row.proposal);
          const refused = refusal?.failures.get(row.index);
          const section = row.proposal.section;
          const full = row.proposal.action !== "remove" && section?.seats.status === "full";
          return skip === null ? (
            <PendingRow
              key={row.index}
              row={row}
              fit={card.fits.get(row.index) ?? null}
              scheduleName={scheduleName}
              expanded={card.expanded === row.index}
              onToggle={() => card.toggleExpanded(row.index)}
              onRemove={() => {
                focus.hold(false);
                card.removeRow(row.index);
              }}
              busy={applying}
              seatsWhen={seatsWhen}
              refusal={
                refusal === null || refused === undefined
                  ? null
                  : // Apply sends a change the server could not save again; asking the advisor for another is for the rest.
                    { row, failure: refused, termLabel: term.label, scheduleName: refusal.scheduleName, onAskAgain: mayPassOnRetry(refused) ? undefined : onAskAgain }
              }
              watch={full ? { termCode: term.code, fullLike: targetSchedule === null ? null : fullReplacedLabel(row, targetSchedule) } : null}
            />
          ) : (
            <SkippedRow
              key={row.index}
              row={row}
              reason={skip}
              onRemove={() => {
                focus.hold(false);
                card.removeRow(row.index);
              }}
              busy={applying}
            />
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2 p-3">
        {alert !== null && (
          <p role="alert" className={cn("flex basis-full items-baseline gap-2 pb-1", smallLine)}>
            <StatusMark tone="full" className="self-center" />
            <span>
              <AiText text={alert} />
            </span>
          </p>
        )}
        {unconfirmed !== null && (
          // Not an error: the changes went, only what came of them is unknown here.
          <p role="status" className={cn("flex basis-full flex-wrap items-baseline gap-x-2 pb-1", smallLine)}>
            <StatusMark tone="unknown" className="self-center" />
            <span className="min-w-0 flex-1">
              <AiText text={unconfirmedSentence(unconfirmed.changeCount, unconfirmed.scheduleName)} />
            </span>
            {onOpenSchedule !== undefined && (
              <Button type="button" variant="link" className={wrappingLinkClassName} onClick={() => onOpenSchedule(unconfirmed.scheduleId)}>
                Open {unconfirmed.scheduleName}
              </Button>
            )}
          </p>
        )}
        {/* One button whether or not it is off, so focus stays on it when the schedules arrive. */}
        <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <Button
            type="button"
            onClick={() => {
              focus.hold(true);
              card.apply();
            }}
            pending={applying}
            disabled={reason !== null}
            aria-describedby={reason === null ? undefined : reasonId}
          >
            {label}
          </Button>
          {reason !== null && (
            <span id={reasonId} className="text-small text-muted-foreground">
              {reason}
            </span>
          )}
        </span>
        <Button type="button" variant="secondary" onClick={card.dismiss} disabled={applying}>
          Dismiss
        </Button>
        {applying ? (
          <p role="status" className="text-small text-muted-foreground">
            Checking conflicts again
          </p>
        ) : (
          notes.length > 0 && (
            <p className={cn(smallLine, "text-muted-foreground")}>
              <AiText text={notes.join(" ")} />
            </p>
          )
        )}
      </div>
    </div>
  );
}

/**
 * "Applied to Plan A · 2 changes" (chat), "Applied · to Plan A just now" (Schedule AI), or "1 of 2
 * applied · to Plan A just now". There is no applied card for an apply that changed nothing: that
 * card stays as it was and says so (map 7.3: never "Applied 0 changes").
 */
function appliedHead({
  appliedCount,
  sentCount,
  name,
  when,
  chosen,
}: {
  appliedCount: number;
  sentCount: number;
  name: string;
  when: string;
  chosen: boolean;
}): ReactNode {
  if (appliedCount < sentCount) {
    return (
      <>
        <b className="font-semibold">
          {appliedCount} of {sentCount} applied
        </b>{" "}
        · to {name} {when}
      </>
    );
  }
  if (chosen) {
    return (
      <>
        <b className="font-semibold">Applied to {name}</b> · {appliedCount} {pluralize(appliedCount, "change")}
      </>
    );
  }
  return (
    <>
      <b className="font-semibold">Applied</b> · to {name} {when}
    </>
  );
}

/** No conflict numbers: the card is not showing the schedule the changes went to. */
const NO_NUMBERS: ReadonlyMap<string, number> = new Map();

function AppliedCard({ card, focus, applied, term, target, onOpenSchedule, onAskAgain, className }: ViewProps & { applied: AppliedRecord }) {
  const name = applied.scheduleName;
  const outcomeOf = (index: number) => applied.outcomes.find((outcome) => outcome.row === index);
  const sent = applied.outcomes.filter((outcome) => outcome.outcome !== "notApplicable");
  const appliedCount = sent.filter((outcome) => outcome.outcome === "applied").length;
  const conflicts = newConflictCount(applied.overlaps);
  // Numbered against the schedule as it is now, so the card and the Schedule page print the same "02".
  const numbers = card.targetSchedule?.id === applied.scheduleId ? conflictNumbers(card.targetSchedule) : NO_NUMBERS;
  const when = useAppliedWhen(applied.at);
  const head = appliedHead({ appliedCount, sentCount: sent.length, name, when, chosen: target.kind === "choose" });
  return (
    <div ref={focus.ref} tabIndex={-1} role="group" aria-label="Applied changes" className={cn(cardFrame, className)}>
      <div className={cn(headFrame, "justify-start")}>
        <p role="status" className="text-small">
          {head}
        </p>
        {conflicts > 0 && <StatusBadge tone="full">{`${conflicts} new ${pluralize(conflicts, "conflict")}`}</StatusBadge>}
      </div>
      <ul aria-label="Changes">
        {card.rows.map((row) => {
          const outcome = outcomeOf(row.index);
          const skip = skipReasonOf(row.proposal);
          if (outcome?.outcome === "applied") {
            return <DoneRow key={row.index} row={row} overlaps={applied.overlaps.filter((overlap) => overlap.row === row.index)} conflictNumbers={numbers} />;
          }
          if (outcome?.outcome === "failed") {
            const failure = outcome.failure ?? "other";
            return (
              <FailedRow
                key={row.index}
                row={row}
                failure={failure}
                termLabel={term.label}
                scheduleName={name}
                onAskAgain={onAskAgain}
                retry={
                  mayPassOnRetry(failure)
                    ? {
                        onRetry: () => {
                          focus.hold(false);
                          card.retryRow(row.index);
                        },
                        pending: card.retryingRow === row.index,
                        disabled: card.phase !== "idle",
                        problem: card.retryProblem?.row === row.index ? card.retryProblem.failure : null,
                      }
                    : undefined
                }
                busy={card.phase !== "idle"}
                onRemove={() => {
                  focus.hold(false);
                  card.removeRow(row.index);
                }}
              />
            );
          }
          return skip === null ? null : <SkippedRow key={row.index} row={row} reason={skip} />;
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        {card.undoProblem !== null && (
          <p role="alert" className={cn("flex basis-full items-baseline gap-2 pb-1", smallLine)}>
            <StatusMark tone="full" className="self-center" />
            <span>
              <AiText text={card.undoProblem.sentence} />
            </span>
          </p>
        )}
        {card.canUndo && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              focus.hold(true);
              card.undo();
            }}
            pending={card.phase === "undoing"}
            disabled={card.phase === "retrying"}
          >
            {undoLabel(card.undoRows, card.phase === "undoing")}
          </Button>
        )}
        {onOpenSchedule !== undefined && (
          <Button type="button" variant="link" className={wrappingLinkClassName} onClick={() => onOpenSchedule(applied.scheduleId)}>
            {conflicts > 0 ? `Fix it in ${name}` : `Open ${name}`}
          </Button>
        )}
        <p className="text-small text-muted-foreground">{appliedSummary(conflicts, name)}</p>
      </div>
    </div>
  );
}
