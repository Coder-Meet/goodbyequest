import type { CSSProperties, ReactElement } from "react";
import { Link } from "react-router-dom";
import { StatusBadge } from "@/components/common/StatusBadge";
import { routes } from "@/app/routes";
import type { LocalDate } from "@/domain/dates";
import type { Section } from "@/domain/section";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type CourseSlot, sectionCode } from "@/features/course-kit";
import { dayName, weekdayOf } from "../lib/calendar";
import { dayForm, weekLines, type WeekLine } from "../lib/blockLines";
import type { BlockLabels } from "../lib/view";
import type { DayBlock } from "../lib/week";
import { cssVars } from "./cssVars";
import { blockLabel, meetingWords, seatCount, sectionLine, seatWords, span, whereWords } from "./words";

/** What a block needs from the page: how to print it and what its details can do. */
export interface BlockActions {
  labels: BlockLabels;
  slotOf: (courseId: string) => CourseSlot;
  titleOf: (courseId: string) => string | null;
  /** "Jan 11 – Apr 12, 2027" for a section with posted dates. */
  datesOf: (section: Section) => string | null;
  onRemove: (section: Section) => void;
  isRemoving: (classNumber: number) => boolean;
  /** Takes the student to the proposal's row on the card. */
  onReview: (proposal: number) => void;
}

interface BlockButtonProps {
  block: DayBlock;
  date: LocalDate;
  view: "week" | "day";
  compact: boolean;
  fromHour: number;
  edges: CSSProperties;
  /** The hover card opens to the left (blocks in the right half of the week). */
  flip: boolean;
  actions?: BlockActions;
}

/** One block: its lines, its hover card, and on click its details with Remove (SC-19, SC-33, SC-34). */
export function BlockButton({ block, date, view, compact, fromHour, edges, flip, actions }: BlockButtonProps) {
  const { section, start, end, conflict, proposal } = block;
  const code = sectionCode(section);
  const day = weekdayOf(date);
  const labels = actions?.labels;
  const narrow = view === "week" && block.placement.columns > 1;
  const title = actions?.titleOf(section.courseId) ?? null;
  const posted = section.location.kind === "room" || section.instructor !== null;
  const where = posted ? whereWords(section) : null;
  const minutes = end - start;

  // The block's name is its whole sentence (sr-only below); the printed fragments are hidden from
  // assistive tech, so the name says each thing once and contains everything shown (WCAG 2.5.3).
  // Each block prints only the lines its height holds (lib/blockLines).
  const form = view === "day" ? dayForm(minutes) : null;
  // The week's where line: the room and the instructor the labels ask for; a half prints the room alone.
  const room = labels?.room === false || section.location.kind !== "room" ? null : section.location.text;
  const instructor = labels?.instructor === false || narrow ? null : section.instructor;
  const blockWhere = [room, instructor].filter((part): part is string => part !== null).join(" · ");
  const fit =
    view === "week"
      ? weekLines(minutes, compact ? (narrow ? "compactHalf" : "compact") : narrow ? "half" : "full", {
          code: section.courseId,
          ...(labels?.section === false ? {} : { section: code }),
          ...(labels?.time === false ? {} : { time: span(start, end) }),
          ...(labels?.seats === true ? { seats: seatWords(section.seats) } : {}),
          ...(blockWhere === "" ? {} : { where: blockWhere }),
          ...(proposal === null ? {} : { proposed: "Proposed" }),
        })
      : null;
  const prints = (line: WeekLine) => fit?.lines.includes(line) === true;
  const detail = (
    <>
      <span className="font-mono tabular">{span(start, end)}</span> · class <span className="font-mono">{section.classNumber}</span> · {seatWords(section.seats)}
    </>
  );
  const lines =
    form === "full" ? (
      <>
        <span aria-hidden="true">
          <span className="sc-blk__code">{section.courseId}</span>
          {title !== null && <span className="font-sans font-medium"> {title}</span>}
        </span>
        <span aria-hidden="true">
          <span className="sc-blk__sec">{proposal === null ? code : `${code} · proposed, not applied`}</span>
          {where !== null && ` · ${where}`}
        </span>
        <span aria-hidden="true">{detail}</span>
      </>
    ) : form !== null ? (
      <>
        <span aria-hidden="true">
          <span className="sc-blk__code">{section.courseId}</span>
          {title !== null && <span className="font-sans font-medium"> {title}</span>} <span className="font-mono">{code}</span>
        </span>
        {form === "folded" && (
          <span aria-hidden="true">
            {detail}
            {where !== null && ` · ${where}`}
          </span>
        )}
      </>
    ) : (
      <>
        {prints("code") && (
          <span className="sc-blk__code" aria-hidden="true">
            {section.courseId}
          </span>
        )}
        {prints("section") && (
          <span className="sc-blk__sec" aria-hidden="true">
            {code}
          </span>
        )}
        {prints("time") && (
          <span className="font-mono tabular" aria-hidden="true">
            {span(start, end)}
          </span>
        )}
        {prints("seats") && (
          <span className="font-mono tabular" aria-hidden="true">
            {seatWords(section.seats)}
          </span>
        )}
        {prints("where") && <span aria-hidden="true">{blockWhere}</span>}
        {prints("proposed") && (
          <span className="sc-blk__prop" aria-hidden="true">
            Proposed
          </span>
        )}
      </>
    );

  return (
    <SectionPopover section={section} proposal={proposal} actions={actions}>
      <button
        type="button"
        className="sc-blk"
        data-c={actions?.slotOf(section.courseId) ?? 1}
        data-type={section.type ?? undefined}
        data-proposed={proposal === null ? undefined : ""}
        data-conflict={conflict === null ? undefined : ""}
        data-hatch={conflict?.hatch}
        data-narrow={narrow || undefined}
        data-wrap={prints("code") && fit?.codeWraps === false && (narrow || compact) ? "none" : undefined}
        data-short={form === "folded" || form === "head" || undefined}
        data-flip={flip || undefined}
        style={cssVars({ "--start": start - fromHour * 60, "--dur": end - start }, edges)}
      >
        <span className="sr-only">{blockLabel(section, day, start, end, { conflict: conflict?.number ?? null, proposal })}</span>
        {lines}
        {!compact && view === "week" && <HoverCard section={section} code={code} title={title} start={start} end={end} day={date} proposed={proposal !== null} />}
      </button>
    </SectionPopover>
  );
}

/**
 * A section's details, opened by clicking its block or its shelf entry (SC-34): title, section,
 * class number, when, dates, room and instructor, seats, the course page (SC-33) and Remove, or
 * Review for a proposal.
 */
export function SectionPopover({ section, proposal, actions, children }: { section: Section; proposal: number | null; actions?: BlockActions; children: ReactElement }) {
  const code = sectionCode(section);
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="grid w-[280px] gap-1 text-dense" aria-label={`${section.courseId} ${code}`}>
        <Details section={section} code={code} title={actions?.titleOf(section.courseId) ?? null} dates={actions?.datesOf(section) ?? null} />
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
          <Button asChild variant="secondary" size="sm">
            <Link to={routes.course(section.courseId)}>Open {section.courseId}</Link>
          </Button>
          {actions !== undefined &&
            (proposal === null ? (
              <Button variant="destructive" size="sm" pending={actions.isRemoving(section.classNumber)} onClick={() => actions.onRemove(section)}>
                Remove <span className="cx">{code}</span>
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => actions.onReview(proposal)}>
                Review P{proposal}
              </Button>
            ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface DetailProps {
  section: Section;
  code: string;
  title: string | null;
  start: number;
  end: number;
}

/** The hover card: the block's detail without opening it (spec e, h). Hidden from assistive tech: the block's name says it all. */
function HoverCard({ section, code, title, start, end, day, proposed }: DetailProps & { day: LocalDate; proposed: boolean }) {
  return (
    <span className="sc-pop" aria-hidden="true">
      <span>
        <b className="font-mono font-semibold">{section.courseId}</b>
        {title !== null && <span className="text-muted-foreground"> {title}</span>}
      </span>
      <span>{sectionLine(section, code)}</span>
      <span>
        {dayName(weekdayOf(day))} <span className="font-mono tabular">{span(start, end)}</span>
      </span>
      <span className="text-muted-foreground">{section.location.kind === "tba" && section.instructor === null ? "Room, instructor TBA" : whereWords(section)}</span>
      <span className="mt-1 flex items-center gap-2.5 border-t border-border pt-1.5">
        <SeatLine section={section} />
      </span>
      {proposed && <span className="text-muted-foreground">Proposed. Nothing changes until you apply it.</span>}
    </span>
  );
}

/** The details a click opens (SC-34): title, section, class number, times, dates, room and instructor, seats. */
function Details({ section, code, title, dates }: Omit<DetailProps, "start" | "end"> & { dates: string | null }) {
  return (
    <>
      <p className="text-ui">
        <b className="font-mono font-semibold">{section.courseId}</b>
        {title !== null && <span> {title}</span>}
      </p>
      <p>{sectionLine(section, code)}</p>
      <p>{meetingWords(section)}</p>
      {dates !== null && <p className="text-muted-foreground">{dates}</p>}
      <p className="text-muted-foreground">{whereWords(section)}</p>
      <p className="flex items-center gap-2.5">
        <SeatLine section={section} />
      </p>
    </>
  );
}

/** "73/81" and the status word with its mark; "Seats N/A" alone when the numbers are not known. */
function SeatLine({ section }: { section: Section }) {
  const count = seatCount(section.seats);
  return (
    <>
      {count !== null && <span className="font-mono tabular">{count}</span>}
      <StatusBadge tone={section.seats.status} />
    </>
  );
}
