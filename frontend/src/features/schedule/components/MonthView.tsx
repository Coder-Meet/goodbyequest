import "./month.css";
import { useState } from "react";
import type { LocalDate } from "@/domain/dates";
import { sectionName } from "@/features/course-kit";
import { CodeText } from "@/lib/codeText";
import type { Plan } from "../hooks/usePlan";
import { monthWeeks, sameDate } from "../lib/calendar";
import { listNames } from "../lib/listNames";
import { dayColumn, type ProposedSection } from "../lib/week";
import { type AgendaActions, AgendaList } from "./DayAgenda";
import { MonthGrid } from "./MonthGrid";

export interface MonthViewProps {
  plan: Plan;
  /** Any date of the month shown. */
  date: LocalDate;
  today: LocalDate;
  waiting: readonly ProposedSection[];
  compact: boolean;
  agendaActions: AgendaActions;
  /** Desktop: a day opens in the Day view (SC-32). */
  onOpenDay: (date: LocalDate) => void;
}

/**
 * The Month view (SC-32; spec f): the grid, a note naming what the month leaves out (proposals and
 * classes with no set time), and on a phone the picked day's classes listed under it.
 */
export function MonthView({ plan, date, today, waiting, compact, agendaActions, onOpenDay }: MonthViewProps) {
  const [picked, setPicked] = useState<LocalDate | null>(null);
  const chosen = picked !== null && picked.month === date.month && picked.year === date.year ? picked : date;
  const firstDay = plan.span?.posted === true ? plan.span.start : null;
  const missing = monthLeavesOut(
    waiting.map((proposal) => `P${proposal.number}`),
    plan.shelf.map(sectionName),
  );

  return (
    <>
      <MonthGrid
        weeks={monthWeeks(date)}
        month={date}
        sections={plan.sections}
        conflicts={plan.conflicts}
        slotOf={plan.slotOf}
        today={today}
        firstDay={firstDay}
        compact={compact}
        picked={compact ? chosen : null}
        onPick={compact ? setPicked : onOpenDay}
      />
      {missing !== null && (
        <p className="px-0 pt-2.5 text-small text-muted-foreground max-tablet:px-margin">
          <CodeText text={`Month shows ${plan.schedule.name} as it stands: ${missing}. ${compact ? "Tap a day to list it." : "Open a day for times and seats."}`} />
        </p>
      )}
      {compact && (
        <div className="mt-3 border-t-2 border-ink">
          <AgendaList
            column={dayColumn(chosen, plan.sections, [], plan.conflicts)}
            actions={agendaActions}
            note={firstDay !== null && sameDate(chosen, firstDay) ? "The first day of classes. Tap another day to list it here." : undefined}
          />
        </div>
      )}
    </>
  );
}

/** "P1 is not on it, and BET 210 LEC 081 has no set time, so it is not on any day"; null when nothing is left out. */
function monthLeavesOut(proposals: readonly string[], untimed: readonly string[]): string | null {
  const parts = [
    proposals.length === 0 ? null : `${listNames(proposals)} ${proposals.length === 1 ? "is" : "are"} not on it`,
    untimed.length === 0
      ? null
      : `${listNames(untimed)} ${untimed.length === 1 ? "has no set time, so it is" : "have no set time, so they are"} not on any day`,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(", and ");
}
