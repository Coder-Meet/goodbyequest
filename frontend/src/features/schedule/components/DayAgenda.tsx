import { useRef, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { ConflictTag } from "@/components/common/Counts";
import { Tag } from "@/components/common/Tag";
import { RemoveIcon } from "@/components/common/icons";
import { PenProposalMark, type ProposalNumber } from "@/components/common/pen/Pen";
import { Button } from "@/components/ui/button";
import { routes } from "@/app/routes";
import { CodeText } from "@/lib/codeText";
import type { LocalDate } from "@/domain/dates";
import { type CourseSlot, sectionCode, sectionName } from "@/features/course-kit";
import { pluralize } from "@/lib/format";
import { dayName, longDayName, monthDay, sameDate, weekdayOf } from "../lib/calendar";
import type { DayBlock, DayColumn } from "../lib/week";
import { cssVars } from "./cssVars";
import { classCount, clock, seatCount, seatWords } from "./words";

export interface AgendaActions {
  slotOf: (courseId: string) => CourseSlot;
  /** "replaces LEC 003" for a swap's proposal. */
  replacedOf: (proposal: number) => string | null;
  onRemove: (block: DayBlock) => void;
  isRemoving: (classNumber: number) => boolean;
  onReview: (proposal: number) => void;
}

const LATTICE_HOURS = 11;
const isProposalNumber = (value: number): value is ProposalNumber => Number.isInteger(value) && value >= 1 && value <= 9;

/** The day's hours as a lattice of eleven cells, lit where a class meets: the day at a glance. */
function Lattice({ column, fromHour }: { column: DayColumn; fromHour: number }) {
  return (
    <svg viewBox={`0 0 ${LATTICE_HOURS * 4} 6`} aria-hidden="true">
      {Array.from({ length: LATTICE_HOURS }, (_, index) => {
        const hourStart = (fromHour + index) * 60;
        const lit = column.blocks.some((block) => block.proposal === null && block.start < hourStart + 60 && block.end > hourStart);
        return <rect key={index} className={lit ? "l" : undefined} x={index * 4} y={0} width={3} height={6} />;
      })}
    </svg>
  );
}

export interface DayAgendaProps {
  columns: readonly DayColumn[];
  selected: LocalDate;
  onSelect: (date: LocalDate) => void;
  fromHour: number;
  actions: AgendaActions;
}

/**
 * The phone's default (spec f, Schedule: the day agenda): a switcher of the week's days, each with
 * its lattice and its count or conflict, then the chosen day's classes in order, each with Remove
 * (44px) or, for a proposal, Review.
 */
export function DayAgenda({ columns, selected, onSelect, fromHour, actions }: DayAgendaProps) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = columns.find((column) => sameDate(column.date, selected)) ?? columns[0];
  const move = (event: KeyboardEvent, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = columns[(index + step + columns.length) % columns.length];
    if (next === undefined) return;
    onSelect(next.date);
    tabs.current[(index + step + columns.length) % columns.length]?.focus();
  };

  return (
    <div>
      <div className="sc-dayseg" role="tablist" aria-label="Day" style={cssVars({ "--days": columns.length })}>
        {columns.map((column, index) => {
          const isSelected = current !== undefined && sameDate(column.date, current.date);
          const count = column.blocks.filter((block) => block.proposal === null).length;
          return (
            <button
              key={`${column.date.month}-${column.date.day}`}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`sc-day-${index}`}
              aria-selected={isSelected}
              aria-controls="sc-agenda"
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onSelect(column.date)}
              onKeyDown={(event) => move(event, index)}
            >
              <span className="text-ui font-semibold">{dayName(weekdayOf(column.date))}</span>
              <Lattice column={column} fromHour={fromHour} />
              <span className="h-5 text-small leading-5">{column.conflicts[0] === undefined ? classCount(count) : <ConflictTag number={column.conflicts[0]} />}</span>
            </button>
          );
        })}
      </div>
      {current !== undefined && (
        <section id="sc-agenda" role="tabpanel" aria-labelledby={`sc-day-${columns.indexOf(current)}`}>
          <AgendaList column={current} actions={actions} />
        </section>
      )}
    </div>
  );
}

/** One day's classes in order: the agenda under the phone's day switcher and under its month. */
export function AgendaList({ column, actions, note }: { column: DayColumn; actions: AgendaActions; note?: string }) {
  const classes = column.blocks.filter((block) => block.proposal === null).length;
  const heading = `${longDayName(weekdayOf(column.date))} `;
  const conflictWords = column.conflicts.length === 0 ? "" : ` · ${column.conflicts.length} ${pluralize(column.conflicts.length, "conflict")}`;
  const blocks = [...column.blocks].sort((a, b) => a.start - b.start || Number(a.proposal !== null) - Number(b.proposal !== null));
  return (
    <>
      <div className="flex items-baseline justify-between gap-3 px-margin pb-2 pt-3.5">
        <h3 className="text-title-3">
          {heading}
          <span className="font-mono font-normal text-muted-foreground">{monthDay(column.date)}</span>
        </h3>
        <span className="text-small text-muted-foreground">
          {classCount(classes)}
          {conflictWords}
        </span>
      </div>
      {blocks.length === 0 ? (
        <p className="border-t border-border px-margin py-3 text-dense text-muted-foreground">No classes.</p>
      ) : (
        blocks.map((block) => <AgendaRow key={block.key} block={block} column={column} actions={actions} />)
      )}
      {note !== undefined && <p className="px-margin pt-3 text-dense text-muted-foreground">{note}</p>}
    </>
  );
}

function AgendaRow({ block, column, actions }: { block: DayBlock; column: DayColumn; actions: AgendaActions }) {
  const { section, proposal, conflict } = block;
  const code = sectionCode(section);
  const other =
    conflict === null
      ? null
      : column.blocks.find((candidate) => candidate !== block && candidate.proposal === null && candidate.conflict?.number === conflict.number);
  const replaced = proposal === null ? null : actions.replacedOf(proposal);
  const sentence = [
    other === undefined || other === null ? null : `Overlaps ${sectionName(other.section)}`,
    proposal === null ? null : replaced === null ? "Proposed" : `Proposed · replaces ${replaced}`,
    // The agenda prints a status word only when there is something to warn about (spec f, phone day).
    section.seats.status === "open" ? seatCount(section.seats) : seatWords(section.seats),
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <div className="sc-arow" data-c={actions.slotOf(section.courseId)} data-conflict={conflict === null ? undefined : ""} data-proposed={proposal === null ? undefined : ""}>
      <span className="grid gap-0.5 font-mono text-dense tabular">
        {clock(block.start)}
        <span className="text-subtle">{clock(block.end)}</span>
      </span>
      <i className="sc-arow__sw" aria-hidden="true" />
      <div className="grid min-w-0 gap-[3px]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          {/* A 44px hit area that does not make the line taller (spec j). */}
          <Link to={routes.course(section.courseId)} className="relative font-mono after:absolute after:-inset-x-1 after:-inset-y-3 after:content-['']">
            {section.courseId}
          </Link>
          <Tag label={code} />
          {conflict !== null && <ConflictTag number={conflict.number} />}
          {proposal !== null && isProposalNumber(proposal) && <PenProposalMark number={proposal} className="-my-1.5 scale-75" />}
        </p>
        <p className={conflict === null ? "text-dense text-muted-foreground" : "text-dense text-destructive"}>
          <CodeText text={sentence} codes={[seatCount(section.seats) ?? "", replaced ?? ""]} />
        </p>
      </div>
      {proposal === null ? (
        <Button variant="ghost" size="icon" pending={actions.isRemoving(section.classNumber)} onClick={() => actions.onRemove(block)} aria-label={`Remove ${sectionName(section)}`}>
          <RemoveIcon />
        </Button>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => actions.onReview(proposal)}>
          Review
        </Button>
      )}
    </div>
  );
}
