import type { CSSProperties, ReactNode } from "react";
import { ConflictTag } from "@/components/common/Counts";
import { PenProposalMark, PenTick, type ProposalNumber } from "@/components/common/pen/Pen";
import type { LocalDate } from "@/domain/dates";
import { pluralize } from "@/lib/format";
import { dayName, longDayName, monthDay, sameDate, weekdayOf } from "../lib/calendar";
import type { HourRange, Placement } from "../lib/layout";
import type { DayBlock, DayColumn } from "../lib/week";
import { type BlockActions, BlockButton } from "./Block";
import { cssVars } from "./cssVars";
import { classCount } from "./words";

export interface WeekGridProps {
  columns: readonly DayColumn[];
  view: "week" | "day";
  /** The phone's compact week: 40px hours, codes on two lines, no hover cards. */
  compact?: boolean;
  hours: HourRange;
  today: LocalDate;
  /** Classes on each day a class added outside the student's choice ("Added: 1 class"). */
  added?: ReadonlyMap<number, number>;
  /** Class numbers applied a moment ago: the pen ticks each once. */
  justApplied?: readonly number[];
  label: string;
  busy?: boolean;
  /** Drawn over the week: the loading line or the error card. */
  overlay?: ReactNode;
  actions?: BlockActions;
}

const hourMark = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
const dateKey = (date: LocalDate) => `${date.year}-${date.month}-${date.day}`;

/** A block's left and right edges: 3px from the day lines, 1px between two halves (spec e, Course block). */
function edges({ column, columns }: Placement): CSSProperties {
  const share = 100 / columns;
  return {
    left: column === 0 ? "3px" : `calc(${column * share}% + 1px)`,
    right: column === columns - 1 ? "3px" : `calc(${(columns - column - 1) * share}% + 1px)`,
  };
}

const isProposalNumber = (value: number): value is ProposalNumber => Number.isInteger(value) && value >= 1 && value <= 9;

/**
 * The week and the day (SC-16 to SC-21, SC-23, SC-27 to SC-29): the hairline grid, one column per
 * visible day, blocks placed by time, overlapping ones side by side, conflicts ringed and numbered,
 * proposals dashed with their P-number written above them. Blocks are buttons in day then time
 * order, so the keyboard reads the week as a student would.
 */
export function WeekGrid({ columns, view, compact = false, hours, today, added, justApplied = [], label, busy = false, overlay, actions }: WeekGridProps) {
  const hourCount = hours.to - hours.from;
  const top = (start: number, lift: number) => `calc(${(start - hours.from * 60) / 60} * var(--hour) - ${lift}px)`;
  // The pen writes once per proposal and ticks once per applied section: on the first day it meets.
  const firstColumnWith = (match: (block: DayBlock) => boolean) => columns.find((column) => column.blocks.some(match));

  return (
    <div
      className="sc-cal"
      data-view={view}
      data-compact={compact || undefined}
      style={cssVars({ "--hours": hourCount, "--days": columns.length, "--sc-cols": `repeat(${columns.length}, minmax(0, 1fr))` })}
      role="group"
      aria-label={label}
      aria-busy={busy || undefined}
    >
      <div className="sc-cal__head">
        <div />
        {columns.map((column) => {
          const isToday = sameDate(column.date, today);
          const addedCount = added?.get(weekdayOf(column.date)) ?? 0;
          const waiting = view === "day" ? [...new Set(column.blocks.flatMap((block) => (block.proposal === null ? [] : [block.proposal])))] : [];
          const notes = [
            column.conflicts.length > 0 ? `${column.conflicts.length} ${pluralize(column.conflicts.length, "conflict")}` : null,
            waiting.length > 0 ? `${waiting.map((number) => `P${number}`).join(", ")} waiting` : null,
          ].filter((note): note is string => note !== null);
          return (
            <div key={dateKey(column.date)} className="sc-day" aria-current={isToday ? "date" : undefined}>
              <b>{view === "day" ? longDayName(weekdayOf(column.date)) : dayName(weekdayOf(column.date))}</b>
              <span className="font-mono text-data text-muted-foreground">{compact ? column.date.day : monthDay(column.date)}</span>
              {isToday && <span className="text-small font-semibold">Today</span>}
              {notes.length > 0 && <small>{notes.join(" · ")}</small>}
              {addedCount > 0 && <small data-tone="added">Added: {classCount(addedCount)}</small>}
            </div>
          );
        })}
      </div>
      <div className="sc-cal__body">
        <div className="sc-cal__lines" aria-hidden="true" />
        <div className="sc-gutter" aria-hidden="true">
          {Array.from({ length: hourCount }, (_, index) => (
            <span key={hours.from + index} style={cssVars({ "--i": index })}>
              {hourMark(hours.from + index)}
            </span>
          ))}
        </div>
        {columns.map((column, dayIndex) => (
          <div key={dateKey(column.date)} className="sc-col">
            {column.blocks.map((block) => (
              <BlockButton
                key={block.key}
                block={block}
                date={column.date}
                view={view}
                compact={compact}
                fromHour={hours.from}
                edges={edges(block.placement)}
                flip={view === "day" ? block.placement.column > 0 : dayIndex >= columns.length / 2}
                actions={actions}
              />
            ))}
            {column.marks.map((mark) => (
              <span key={mark.number} data-tag="" style={{ left: `${mark.left * 100}%`, top: top(mark.start, 10) }}>
                <ConflictTag number={mark.number} />
              </span>
            ))}
            {!compact &&
              column.blocks.map((block) => {
                const { proposal } = block;
                if (proposal !== null && isProposalNumber(proposal) && firstColumnWith((other) => other.proposal === proposal) === column) {
                  return (
                    <span
                      key={`pen-${block.key}`}
                      data-pen=""
                      style={view === "day" ? { left: "calc(50% - 23px)", top: top(block.start, 41) } : { right: "2px", top: top(block.start, 41) }}
                    >
                      <PenProposalMark number={proposal} draw="mount" />
                    </span>
                  );
                }
                const { classNumber } = block.section;
                const applied = proposal === null && justApplied.includes(classNumber);
                if (applied && firstColumnWith((other) => other.proposal === null && other.section.classNumber === classNumber) === column) {
                  return (
                    <span key={`tick-${block.key}`} data-pen="" className="h-7 w-[34px]" style={{ right: "8px", top: top(block.start, 34) }}>
                      <PenTick draw="mount" className="h-full w-full" />
                    </span>
                  );
                }
                return null;
              })}
          </div>
        ))}
        {overlay}
      </div>
    </div>
  );
}
