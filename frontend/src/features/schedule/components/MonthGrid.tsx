import { ConflictTag } from "@/components/common/Counts";
import type { LocalDate } from "@/domain/dates";
import type { Section } from "@/domain/section";
import type { CourseSlot, PlanConflict } from "@/features/course-kit";
import { pluralize } from "@/lib/format";
import { meetingsOnDate } from "../lib/blocks";
import { longDayName, monthDay, rangeLabel, sameDate, weekdayOf } from "../lib/calendar";
import { dayColumn } from "../lib/week";
import { cssVars } from "./cssVars";
import { classCount, clock } from "./words";

export interface MonthGridProps {
  weeks: readonly LocalDate[][];
  /** Any date of the month shown. */
  month: LocalDate;
  sections: readonly Section[];
  conflicts: readonly PlanConflict[];
  slotOf: (courseId: string) => CourseSlot;
  today: LocalDate;
  /** The first day of classes, marked when it is in the month. */
  firstDay: LocalDate | null;
  /** Desktop: open the date in the Day view (SC-32). Phone: list its classes under the grid. */
  onPick: (date: LocalDate) => void;
  /** Phones: seven equal columns, colour ticks, and the picked day. */
  compact?: boolean;
  picked?: LocalDate | null;
}

/** A month cell shows this many classes, then "+N more" (SC-32). */
const CHIPS_PER_DAY = 3;

const HEADS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/**
 * The month (SC-32; spec f): Monday to Sunday, weekends narrow, a chip in the course's colour per
 * class with its time, the conflict's number on the days it happens. Each day is a button. The
 * schedule as it stands: proposals and classes with no set time are not on it (the note says so).
 */
export function MonthGrid({ weeks, month, sections, conflicts, slotOf, today, firstDay, onPick, compact = false, picked = null }: MonthGridProps) {
  return (
    <div className="sc-month" data-compact={compact || undefined}>
      <div
        className="sc-month__grid"
        role="group"
        aria-label={rangeLabel("month", month, [])}
        style={cssVars({ "--sc-cols": compact ? "repeat(7, minmax(0, 1fr))" : "repeat(5, minmax(0, 1fr)) repeat(2, minmax(0, 0.55fr))" })}
      >
        {HEADS.map((head) => (
          <span key={head} className="sc-mhead type-label" aria-hidden="true">
            {compact ? head.charAt(0) : head}
          </span>
        ))}
        {weeks.flat().map((date) => (
          <MonthCell
            key={`${date.year}-${date.month}-${date.day}`}
            date={date}
            inMonth={date.month === month.month}
            sections={sections}
            conflicts={conflicts}
            slotOf={slotOf}
            isToday={sameDate(date, today)}
            isFirstDay={firstDay !== null && sameDate(date, firstDay)}
            compact={compact}
            picked={picked !== null && sameDate(date, picked)}
            onPick={onPick}
          />
        ))}
      </div>
    </div>
  );
}

interface MonthCellProps {
  date: LocalDate;
  inMonth: boolean;
  sections: readonly Section[];
  conflicts: readonly PlanConflict[];
  slotOf: (courseId: string) => CourseSlot;
  isToday: boolean;
  isFirstDay: boolean;
  compact: boolean;
  picked: boolean;
  onPick: (date: LocalDate) => void;
}

function MonthCell({ date, inMonth, sections, conflicts, slotOf, isToday, isFirstDay, compact, picked, onPick }: MonthCellProps) {
  const meetings = meetingsOnDate(sections, date);
  const column = dayColumn(date, sections, [], conflicts);
  const conflictOf = (classNumber: number) => column.blocks.find((block) => block.section.classNumber === classNumber)?.conflict?.number ?? null;
  const weekday = weekdayOf(date);
  const label = [
    `${longDayName(weekday)} ${monthDay(date)}`,
    meetings.length === 0 ? "no classes" : classCount(meetings.length),
    column.conflicts.length === 0 ? null : `${column.conflicts.length} ${pluralize(column.conflicts.length, "conflict")}`,
    isFirstDay ? "first day of classes" : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
  const shown = meetings.slice(0, CHIPS_PER_DAY);

  return (
    <button
      type="button"
      className="sc-mcell"
      data-weekend={!compact && (weekday === 0 || weekday === 6) ? "" : undefined}
      data-out={inMonth ? undefined : ""}
      aria-current={isToday ? "date" : undefined}
      aria-pressed={compact ? picked : undefined}
      onClick={() => onPick(date)}
    >
      <span className="sr-only">{label}</span>
      <span className="font-mono text-dense text-muted-foreground" aria-hidden="true">
        {date.day}
      </span>
      {compact ? (
        meetings.length > 0 && (
          <>
            <span className="sc-bars" aria-hidden="true">
              {meetings.map((meeting) => (
                <i key={meeting.section.classNumber} data-c={slotOf(meeting.section.courseId)} />
              ))}
            </span>
            {column.conflicts[0] === undefined ? (
              <span className="text-dense text-muted-foreground" aria-hidden="true">
                {meetings.length}
              </span>
            ) : (
              <span aria-hidden="true">
                <ConflictTag number={column.conflicts[0]} />
              </span>
            )}
          </>
        )
      ) : (
        <>
          {isFirstDay && (
            <span className="text-small font-medium" aria-hidden="true">
              First day of classes
            </span>
          )}
          {shown.map((meeting) => {
            const conflict = conflictOf(meeting.section.classNumber);
            return (
              <span key={meeting.section.classNumber} className="sc-mchip" data-c={slotOf(meeting.section.courseId)} aria-hidden="true">
                <b>{meeting.section.courseId}</b>
                <span className="font-mono">{clock(meeting.start)}</span>
                {conflict !== null && <ConflictTag number={conflict} className="ml-auto h-4 min-w-5" />}
              </span>
            );
          })}
          {meetings.length > CHIPS_PER_DAY && (
            <span className="text-small text-muted-foreground" aria-hidden="true">
              +{meetings.length - CHIPS_PER_DAY} more
            </span>
          )}
        </>
      )}
    </button>
  );
}
