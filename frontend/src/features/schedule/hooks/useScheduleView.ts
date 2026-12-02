import { useCallback, useState } from "react";
import { type LocalDate, localDateOf } from "@/domain/dates";
import { shiftDate } from "../lib/calendar";
import { type ClassSpan, openingDate } from "../lib/term";
import { DEFAULT_VIEW, type ViewSettings, viewOf } from "../lib/view";
import { saveViewSettings, useViewSettings } from "../stores/scheduleUiStore";

export interface ScheduleView {
  settings: ViewSettings;
  change: (change: Partial<ViewSettings>) => void;
  date: LocalDate;
  today: LocalDate;
  setDate: (date: LocalDate) => void;
  step: (direction: 1 | -1) => void;
  /** Opens a date in the Day view (a month cell, SC-32). */
  openDay: (date: LocalDate) => void;
}

/**
 * How the schedule is shown. The settings are the schedule's own and remembered (SC-48); until the
 * student picks a view, a phone shows the day agenda (its designed default) and a desktop the week,
 * whatever else they changed. The date is never remembered: the page opens on today, or on the
 * nearest end of the term outside it (SC-49).
 */
export function useScheduleView(scheduleId: number | null, span: ClassSpan | null, isPhone: boolean): ScheduleView {
  const stored = useViewSettings(scheduleId);
  const settings = viewOf(stored, isPhone ? "day" : DEFAULT_VIEW.mode);
  const [today] = useState(() => localDateOf(new Date()));
  const [picked, setPicked] = useState<LocalDate | null>(null);
  const date = picked ?? openingDate(today, span);

  const change = useCallback(
    (update: Partial<ViewSettings>) => {
      if (scheduleId !== null) saveViewSettings(scheduleId, (current) => ({ ...current, ...update }));
    },
    [scheduleId],
  );

  return {
    settings,
    change,
    date,
    today,
    setDate: setPicked,
    step: (direction) => setPicked(shiftDate(date, settings.mode, direction)),
    openDay: (target) => {
      setPicked(target);
      change({ mode: "day" });
    },
  };
}
