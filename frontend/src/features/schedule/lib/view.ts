import { z } from "zod";
import type { Weekday } from "@/domain/dayPattern";
import type { LegacyScheduleView } from "@/stores/legacyScheduleMigration";
import { type ViewMode, WEEK_ORDER } from "./calendar";
import type { HourRange } from "./layout";

/**
 * How one schedule is shown, remembered per schedule (SC-48). Days are written choices, not seven
 * toggles (DESIGN-SPEC Switch, f Schedule): a class on Saturday or Sunday adds its own day, so no
 * class is ever on a hidden day (SC-26), and at least five days always show (SC-31).
 */
export type DaysChoice = "weekdays" | "monToSat" | "everyDay";

export interface BlockLabels {
  section: boolean;
  time: boolean;
  seats: boolean;
  /** Printed only where UW has posted one ("Prof" and "Room" in SC-30). */
  room: boolean;
  instructor: boolean;
}

export interface ViewSettings {
  mode: ViewMode;
  days: DaysChoice;
  hours: HourRange;
  /** "Fit to my classes": the hours grow to hold every class (SC-29). */
  fit: boolean;
  labels: BlockLabels;
}

/**
 * A schedule's remembered settings. The mode stays null until the student picks one, so the same
 * schedule opens on the day agenda on a phone and on the week at a desk (SC-48).
 */
export interface StoredView extends Omit<ViewSettings, "mode"> {
  mode: ViewMode | null;
}

/** Start hours 6 AM to 5 PM, end hours 1 PM to midnight (SC-30). */
export const START_HOURS: readonly number[] = Array.from({ length: 12 }, (_, index) => 6 + index);
export const END_HOURS: readonly number[] = Array.from({ length: 12 }, (_, index) => 13 + index);

export const DEFAULT_VIEW: ViewSettings = {
  mode: "week",
  days: "weekdays",
  hours: { from: 8, to: 19 },
  fit: true,
  labels: { section: true, time: true, seats: false, room: true, instructor: true },
};

export const UNSET_VIEW: StoredView = { ...DEFAULT_VIEW, mode: null };

/** The settings on screen: the stored ones, with the device's mode while none was picked. */
export function viewOf(stored: StoredView | null, deviceMode: ViewMode): ViewSettings {
  const view = stored ?? UNSET_VIEW;
  return { ...view, mode: view.mode ?? deviceMode };
}

const PRESET_DAYS: Readonly<Record<DaysChoice, readonly Weekday[]>> = {
  weekdays: [1, 2, 3, 4, 5],
  monToSat: [1, 2, 3, 4, 5, 6],
  everyDay: [1, 2, 3, 4, 5, 6, 0],
};

/** The days a week shows: the student's choice plus any day a class meets, Monday first. */
export function visibleDays(choice: DaysChoice, classDays: readonly Weekday[]): Weekday[] {
  return WEEK_ORDER.filter((day) => PRESET_DAYS[choice].includes(day) || classDays.includes(day));
}

/** Days a class added by itself, outside the student's choice ("Added: 1 class" on its head). */
export function addedDays(choice: DaysChoice, classDays: readonly Weekday[]): Weekday[] {
  return classDays.filter((day) => !PRESET_DAYS[choice].includes(day));
}

/** "12:00", and "Midnight" for the end of the day (SC-31: never "12 PM"). */
export function hourLabel(hour: number): string {
  return hour === 24 ? "Midnight" : `${String(hour).padStart(2, "0")}:00`;
}

/** Clamps hours into the offered ranges, with the start always before the end (SC-31). */
export function validHours({ from, to }: HourRange): HourRange {
  const start = Math.min(Math.max(Math.round(from), 6), 17);
  const end = Math.min(Math.max(Math.round(to), 13), 24);
  return end > start ? { from: start, to: end } : { from: start, to: Math.max(end, start + 1, 13) };
}

const bool = (fallback: boolean) => z.boolean().catch(fallback);

/**
 * Stored settings are read field by field: a bad field falls back to its default and the rest is
 * kept, so a malformed entry never breaks the page (SC-50, BUG-43).
 */
export const storedViewSchema: z.ZodType<StoredView, z.ZodTypeDef, unknown> = z
  .object({
    mode: z.enum(["day", "week", "month"]).nullable().catch(null),
    days: z.enum(["weekdays", "monToSat", "everyDay"]).catch(DEFAULT_VIEW.days),
    hours: z
      .object({ from: z.number().finite(), to: z.number().finite() })
      .transform(validHours)
      .catch(DEFAULT_VIEW.hours),
    fit: bool(DEFAULT_VIEW.fit),
    labels: z
      .object({
        section: bool(DEFAULT_VIEW.labels.section),
        time: bool(DEFAULT_VIEW.labels.time),
        seats: bool(DEFAULT_VIEW.labels.seats),
        room: bool(DEFAULT_VIEW.labels.room),
        instructor: bool(DEFAULT_VIEW.labels.instructor),
      })
      .catch(DEFAULT_VIEW.labels),
  })
  .catch(UNSET_VIEW);

/** The old app's settings (`cm-schedule-ui:*`), already checked field by field by the legacy reader. */
export function fromLegacyView(legacy: LegacyScheduleView): StoredView {
  const days = legacy.visibleDays ?? [];
  const choice: DaysChoice = days.includes(0) ? "everyDay" : days.includes(6) ? "monToSat" : "weekdays";
  return {
    mode: legacy.viewMode ?? null,
    days: choice,
    hours:
      legacy.startHour === undefined || legacy.endHour === undefined
        ? DEFAULT_VIEW.hours
        : validHours({ from: legacy.startHour, to: legacy.endHour }),
    fit: DEFAULT_VIEW.fit,
    labels: {
      ...DEFAULT_VIEW.labels,
      room: legacy.showLocation ?? DEFAULT_VIEW.labels.room,
      instructor: legacy.showProfessor ?? DEFAULT_VIEW.labels.instructor,
    },
  };
}
