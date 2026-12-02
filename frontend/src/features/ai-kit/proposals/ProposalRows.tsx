import { type ComponentType, type ReactNode, useId } from "react";
import { ConflictTag, ProposalTag } from "@/components/common/Counts";
import { AddIcon, ChatIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, type IconProps, RefreshIcon, RemoveIcon, SwapIcon } from "@/components/common/icons";
import { StatusBadge, StatusMark } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import type { ProposalFailure, Section, Weekday } from "@/domain";
import { cn } from "@/lib/cn";
import { formatDays, formatTimeRange } from "@/lib/format";
import type { OverlapNote } from "../overlay/messageOverlayStore";
import { AiText } from "../text/AiText";
import { smallLine } from "../text/smallLine";
import { type Fit, pairKey } from "./fit";
import { askAgainRequest, failureSentences, fitSentence, type RequestFailure, retryLabel, skipSentence, wantedTypeWord } from "./proposalCopy";
import type { ProposalRow, SkipReason } from "./rows";
import { WatchLine } from "./WatchLine";
import { ACTION_WORD, type ApplicableAction, changeText, DONE_WORD, meetingParts, replacedLabel, replacedMeeting, roomText, typeWord } from "./words";

/**
 * The proposal card's rows (spec e, Proposal card; m.5, m.10): a 36px column with the P-number as a
 * dashed tag (solid once applied, never circled), then the change. One row type per outcome:
 * waiting to be applied, applied, refused by the server, and left out.
 */

const rowGrid = "grid items-start gap-2.5 border-b border-border p-3";
const ruled = "mt-0.5 border-t border-dashed border-border pt-1.5";

const ACTION_STYLE: Record<ApplicableAction, { tone: string; Icon: ComponentType<IconProps> }> = {
  add: { tone: "text-success", Icon: AddIcon },
  remove: { tone: "text-destructive", Icon: RemoveIcon },
  swap: { tone: "text-warning", Icon: SwapIcon },
};

function asApplicable(action: string): ApplicableAction | null {
  return action === "add" || action === "remove" || action === "swap" ? action : null;
}

function Change({ row }: { row: ProposalRow }) {
  return <span className="cx">{changeText(row.proposal)}</span>;
}

interface DetailLineProps {
  section: Section;
  withSeats: boolean;
  /** When the seats were read, once that is long enough ago to say ("at 10:23"). */
  seatsWhen?: string | null;
  muted?: boolean;
}

/** "Tue Thu 13:00–14:20 · class 5891 · 57/81 Open": when, which, and seats when they are known (PC-06). */
function DetailLine({ section, withSeats, seatsWhen = null, muted = false }: DetailLineProps) {
  const { days, time } = meetingParts(section);
  const showSeats = withSeats && section.seats.status !== "unknown";
  return (
    <p className={cn("text-small", muted && "text-muted-foreground")}>
      {days}
      {time !== null && <span className="ml-1 font-mono tabular">{time}</span>}
      {" · class "}
      <span className="font-mono tabular">{section.classNumber}</span>
      {withSeats && section.instructor !== null && ` · ${section.instructor}`}
      {showSeats && (
        <>
          {" · "}
          <span className="font-mono tabular">
            {section.seats.enrolled}/{section.seats.capacity}
          </span>{" "}
          <StatusBadge tone={section.seats.status} className="align-middle" />
          {seatsWhen !== null && <span className="text-muted-foreground"> {seatsWhen}</span>}
        </>
      )}
    </p>
  );
}

function When({ days, time }: { days: Weekday[]; time: { start: string; end: string } }) {
  return (
    <span className="inline-flex gap-1">
      <span>{formatDays(days)}</span>
      <span className="font-mono tabular">{formatTimeRange(time.start, time.end)}</span>
    </span>
  );
}

/** The schedule's conflict hatch at 10px: a ring and stripes, so a clash is never colour alone (m.2). */
function ClashMark() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2.5 shrink-0 bg-[repeating-linear-gradient(-45deg,hsl(var(--conflict))_0_1.5px,transparent_1.5px_3.5px)] shadow-[inset_0_0_0_1.5px_hsl(var(--conflict))]"
    />
  );
}

function ClashLine({ word, other, days, time }: { word: string; other: string; days: Weekday[]; time: { start: string; end: string } }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <ClashMark />
      <span className="font-medium text-destructive">{word}</span>
      <span className="cx">{other}</span>
      <span aria-hidden="true" className="text-subtle">
        ·
      </span>
      <When days={days} time={time} />
    </span>
  );
}

function FitLine({ fit, row, scheduleName }: { fit: Fit; row: ProposalRow; scheduleName: string }) {
  if (fit.kind === "unknown") return null;
  return (
    <div className={cn(ruled, "grid gap-0.5 text-dense")}>
      {fit.kind === "fits" ? (
        <p className="text-muted-foreground">
          <AiText text={fitSentence(fit, row, scheduleName)} />
        </p>
      ) : (
        fit.overlaps.map(({ section, days, proposal }) =>
          section.time === null ? null : (
            <p key={section.classNumber}>
              <ClashLine
                word={proposal === null ? "Clashes with" : `Clashes with P${proposal},`}
                other={`${section.courseId} ${section.label}`}
                days={days}
                time={section.time}
              />
            </p>
          ),
        )
      )}
    </div>
  );
}

/** Course, credits, class, type and room, and for a swap what it replaces (PC-08). */
function Details({ row, id, hidden }: { row: ProposalRow; id: string; hidden: boolean }) {
  const { proposal } = row;
  const { section, replaces } = proposal;
  const type = typeWord(section?.type ?? null);
  const replacedParts: string[] = [replacedLabel(replaces) ?? "the current section"];
  const replacedWhen = replaces === null ? null : replacedMeeting(replaces);
  if (replacedWhen !== null) replacedParts.push(replacedWhen.time === null ? replacedWhen.days : `${replacedWhen.days} ${replacedWhen.time}`);
  if (replaces !== null && replaces.instructor !== null) replacedParts.push(replaces.instructor);
  return (
    <dl id={id} hidden={hidden} className={cn(ruled, "grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3.5 gap-y-[3px] pt-2 text-dense")}>
      {proposal.courseTitle !== null && <Item term="Course">{proposal.courseTitle}</Item>}
      {proposal.credits !== null && <Item term="Credits">{proposal.credits}</Item>}
      {section !== null && (
        <Item term="Class">
          <span className="font-mono tabular">{section.classNumber}</span>
        </Item>
      )}
      {type !== null && <Item term="Type">{type}</Item>}
      {section !== null && <Item term="Room">{roomText(section.location)}</Item>}
      {proposal.action === "swap" && replaces !== null && (
        <>
          <Item term="Replaces">
            <AiText text={replacedParts.join(", ")} />
          </Item>
          {replaces.location.kind === "room" && <Item term="Old room">{roomText(replaces.location)}</Item>}
        </>
      )}
    </dl>
  );
}

function Item({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function RemoveRowButton({ row, onRemove, disabled }: { row: ProposalRow; onRemove: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove P${row.number} from this proposal`} onClick={onRemove} disabled={disabled}>
      <RemoveIcon size={16} />
    </Button>
  );
}

interface RefusalNoteProps {
  row: ProposalRow;
  failure: ProposalFailure;
  termLabel: string;
  scheduleName: string;
  onAskAgain?: (request: string) => void;
}

/** "Try P2 again" for a refusal that may pass on a second try (m.5), in place of asking again. */
export interface RowRetry {
  onRetry: () => void;
  /** This row is being sent again. */
  pending: boolean;
  /** Something else on the card is running. */
  disabled: boolean;
  /** What the last try said when it failed as a whole; it offers another try only when one can help. */
  problem: RequestFailure | null;
}

/** Why the server refused a change, what is still true, and what next (m.5, `.prow__why`). */
function RefusalNote({ row, failure, termLabel, scheduleName, onAskAgain, retry, children }: RefusalNoteProps & { retry?: RowRetry; children?: ReactNode }) {
  const tryAgain = retry !== undefined && (retry.problem === null || retry.problem.canRetry) ? retry : null;
  const askAgain = tryAgain === null ? onAskAgain : undefined;
  const retryProblem = retry?.problem ?? null;
  return (
    <div className={cn(ruled, "grid gap-1", smallLine)}>
      {failureSentences(row, failure, termLabel, scheduleName).map((sentence) => (
        <p key={sentence}>
          <AiText text={sentence} />
        </p>
      ))}
      {retryProblem !== null && (
        <p role="alert" className="flex items-baseline gap-2">
          <StatusMark tone="full" className="self-center" />
          <span>
            <AiText text={retryProblem.sentence} />
          </span>
        </p>
      )}
      {(tryAgain !== null || askAgain !== undefined || children !== undefined) && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          {tryAgain !== null && (
            <Button type="button" variant="secondary" size="sm" onClick={tryAgain.onRetry} pending={tryAgain.pending} disabled={tryAgain.disabled}>
              {!tryAgain.pending && <RefreshIcon size={16} />}
              {retryLabel(row, tryAgain.pending)}
            </Button>
          )}
          {askAgain !== undefined && (
            <Button type="button" variant="secondary" size="sm" onClick={() => askAgain(askAgainRequest(row, scheduleName))}>
              <ChatIcon size={16} />
              Ask for another {wantedTypeWord(row)}
            </Button>
          )}
          {children}
        </p>
      )}
    </div>
  );
}

/** A refused change keeps the Full mark's colour as a 3px edge inside the row (m.5 `.prow--fail`). */
const refusedEdge = "bg-card shadow-[inset_3px_0_0_hsl(var(--destructive-mark))]";

interface PendingRowProps {
  row: ProposalRow;
  fit: Fit | null;
  scheduleName: string;
  expanded: boolean;
  onToggle: () => void;
  onRemove: () => void;
  busy: boolean;
  seatsWhen: string | null;
  /** Why the server refused this change the last time Apply ran, when it refused every change. */
  refusal: RefusalNoteProps | null;
  /** For a change that puts a full section in the schedule: the watch line's term and wording. */
  watch: { termCode: string; fullLike: string | null } | null;
}

/** A change waiting to be applied (PC-05 to PC-11). */
export function PendingRow({ row, fit, scheduleName, expanded, onToggle, onRemove, busy, seatsWhen, refusal, watch }: PendingRowProps) {
  const detailsId = useId();
  const { proposal } = row;
  const action = asApplicable(proposal.action);
  if (action === null) return null;
  const { tone, Icon } = ACTION_STYLE[action];
  return (
    <li className={cn(rowGrid, "grid-cols-[36px_minmax(0,1fr)_auto]", refusal !== null && refusedEdge)}>
      <ProposalTag number={row.number} />
      <div className="grid min-w-0 gap-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-medium">
          <span className={cn("inline-flex items-center gap-1 text-dense font-semibold", tone)}>
            <Icon size={16} />
            {ACTION_WORD[action]}
          </span>
          <Change row={row} />
        </p>
        {proposal.section !== null && <DetailLine section={proposal.section} withSeats={action !== "remove"} seatsWhen={seatsWhen} />}
        {proposal.reason !== null && (
          <p className={cn(smallLine, "text-muted-foreground")}>
            <AiText text={proposal.reason} />
          </p>
        )}
        {fit !== null && <FitLine fit={fit} row={row} scheduleName={scheduleName} />}
        {watch !== null && proposal.section !== null && <WatchLine section={proposal.section} termCode={watch.termCode} fullLike={watch.fullLike} />}
        {refusal !== null && <RefusalNote {...refusal} />}
        <Details row={row} id={detailsId} hidden={!expanded} />
        <Button type="button" variant="link" aria-expanded={expanded} aria-controls={detailsId} onClick={onToggle} className="justify-self-start">
          {expanded ? "Hide details" : "Details"}
          {expanded ? <ChevronUpIcon size={16} /> : <ChevronDownIcon size={16} />}
        </Button>
      </div>
      <RemoveRowButton row={row} onRemove={onRemove} disabled={busy} />
    </li>
  );
}

/**
 * An applied change: "✓ Swapped", the solid P tag, and any overlap it brought with the conflict's
 * number as the Schedule page prints it (m.5 apply-conflict: "02 Overlaps MATH 135 LEC 001"). A pair
 * no longer in conflict there keeps its sentence and loses its number.
 */
export function DoneRow({ row, overlaps, conflictNumbers }: { row: ProposalRow; overlaps: readonly OverlapNote[]; conflictNumbers: ReadonlyMap<string, number> }) {
  const action = asApplicable(row.proposal.action);
  if (action === null) return null;
  return (
    <li className={cn(rowGrid, "grid-cols-[36px_minmax(0,1fr)]")}>
      <ProposalTag number={row.number} applied />
      <div className="grid min-w-0 gap-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-medium">
          <span className="inline-flex items-center gap-1 text-dense font-semibold text-success">
            <CheckIcon size={16} />
            {DONE_WORD[action]}
          </span>
          <Change row={row} />
        </p>
        {row.proposal.section !== null && <DetailLine section={row.proposal.section} withSeats={false} muted />}
        {overlaps.map((overlap) => {
          const number = conflictNumbers.get(pairKey(overlap.between));
          return (
            <p key={pairKey(overlap.between)} className={cn(ruled, smallLine, "flex flex-wrap items-center gap-x-1.5")}>
              {number !== undefined && <ConflictTag number={number} />}
              <ClashLine word="Overlaps" other={overlap.other} days={overlap.days} time={overlap.time} />
            </p>
          );
        })}
      </div>
    </li>
  );
}

/**
 * A change the server refused while others went through (PC-14; m.5 apply-partial): why, what is
 * still true, and what next: "Try P2 again" when a second try may pass (`retry`), else asking for
 * another, and "Remove P2".
 */
export function FailedRow({ onRemove, busy, ...note }: RefusalNoteProps & { retry?: RowRetry; busy: boolean; onRemove: () => void }) {
  const { row } = note;
  return (
    <li className={cn(rowGrid, "grid-cols-[36px_minmax(0,1fr)]", refusedEdge)}>
      <ProposalTag number={row.number} />
      <div className="grid min-w-0 gap-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-medium">
          <StatusBadge tone="full" className="font-semibold">
            Not applied
          </StatusBadge>
          <Change row={row} />
        </p>
        {row.proposal.section !== null && <DetailLine section={row.proposal.section} withSeats={false} muted />}
        <RefusalNote {...note}>
          <Button type="button" variant="link" onClick={onRemove} disabled={busy}>
            Remove P{row.number}
          </Button>
        </RefusalNote>
      </div>
    </li>
  );
}

/** A change shown but never sent (PC-17; m.10 proposal-unsupported). */
export function SkippedRow({ row, reason, onRemove, busy = false }: { row: ProposalRow; reason: SkipReason; onRemove?: () => void; busy?: boolean }) {
  return (
    <li className={cn(rowGrid, onRemove === undefined ? "grid-cols-[36px_minmax(0,1fr)]" : "grid-cols-[36px_minmax(0,1fr)_auto]", "bg-card")}>
      <ProposalTag number={row.number} />
      <div className="grid min-w-0 gap-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-medium">
          <StatusBadge tone="unknown" className="font-semibold">
            {reason === "unsupported" ? "Unsupported change" : "Incomplete change"}
          </StatusBadge>
          <Change row={row} />
        </p>
        <p className={cn(ruled, "text-small")}>{skipSentence(row, reason)}</p>
      </div>
      {onRemove !== undefined && <RemoveRowButton row={row} onRemove={onRemove} disabled={busy} />}
    </li>
  );
}
