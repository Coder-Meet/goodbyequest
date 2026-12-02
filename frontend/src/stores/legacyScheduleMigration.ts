import { importOnce, isIntegerIn, isRecord, readJson, TERM_CODE } from "./legacyRead";
import { safeStorage } from "./storage";

/**
 * Readers for the schedule page's old settings (G-17, FRONTEND-MAP 5.6), apart from
 * `legacyMigration.ts` so only the schedule page's chunk carries them. The same rules hold: values
 * are validated field by field, each group goes to the first store that asks on the browser, and
 * the old keys stay for a rollback to the old app.
 */

const KEYS = {
  courseColors: "cm-course-colors",
  scheduleViewPrefix: "cm-schedule-ui:",
  scheduleLastActivePrefix: "cm-schedule-ui-last-active:",
} as const;

const SCHEDULE_ID = /^[1-9]\d{0,9}$/;
const COURSE_COLOUR_SLOTS = 8;
const MAX_COURSE_ID_LENGTH = 64;
const VIEW_MODES = ["week", "day", "month"] as const;

/**
 * Course colours from `cm-course-colors` (`{"CS 135": 3}`, a palette slot from 0 to 7). Entries
 * that are not valid are dropped one by one; null when none is left.
 */
export function importLegacyCourseColors(): Record<string, number> | null {
  return importOnce("course-colours", readCourseColors);
}

function readCourseColors(): Record<string, number> | null {
  const stored = readJson(KEYS.courseColors);
  if (!isRecord(stored)) return null;
  const valid = Object.entries(stored).filter(
    (entry): entry is [string, number] =>
      entry[0].trim() !== "" &&
      entry[0].length <= MAX_COURSE_ID_LENGTH &&
      isIntegerIn(entry[1], 0, COURSE_COLOUR_SLOTS - 1),
  );
  // fromEntries defines own properties, so a "__proto__" course id cannot touch the prototype.
  return valid.length > 0 ? Object.fromEntries(valid) : null;
}

export interface LegacyScheduleView {
  viewMode?: (typeof VIEW_MODES)[number];
  /** Days shown in the week view, Sunday = 0, sorted and without repeats. */
  visibleDays?: number[];
  /** Present together or not at all: the first and last hour of the calendar, start < end. */
  startHour?: number;
  endHour?: number;
  showProfessor?: boolean;
  showLocation?: boolean;
}

export interface LegacyScheduleUi {
  /** Term code to the schedule that was open last in that term. */
  lastActiveByTerm: Record<string, number>;
  /** Schedule id to its view settings. Schedule ids are unique across terms. */
  viewsBySchedule: Record<string, LegacyScheduleView>;
}

function parseVisibleDays(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || !value.every((day) => isIntegerIn(day, 0, 6))) return undefined;
  return [...new Set<number>(value)].sort((a, b) => a - b);
}

function parseScheduleView(value: unknown): LegacyScheduleView | null {
  if (!isRecord(value)) return null;
  const view: LegacyScheduleView = {};
  const viewMode = VIEW_MODES.find((mode) => mode === value.viewMode);
  if (viewMode !== undefined) view.viewMode = viewMode;
  const visibleDays = parseVisibleDays(value.visibleDays);
  if (visibleDays !== undefined) view.visibleDays = visibleDays;
  const { startHour, endHour } = value;
  // An end hour of 24 is midnight, the latest the old settings allowed.
  if (isIntegerIn(startHour, 0, 23) && isIntegerIn(endHour, 1, 24) && startHour < endHour) {
    view.startHour = startHour;
    view.endHour = endHour;
  }
  if (typeof value.showProfessor === "boolean") view.showProfessor = value.showProfessor;
  if (typeof value.showLocation === "boolean") view.showLocation = value.showLocation;
  // currentDateISO, showAiChat and showAiHistory are dropped on purpose (FRONTEND-MAP 5.6).
  return Object.keys(view).length > 0 ? view : null;
}

/**
 * The schedule page's view settings from `cm-schedule-ui:<term>:<scheduleId>` and the last open
 * schedule from `cm-schedule-ui-last-active:<term>`; null when none held anything valid.
 */
export function importLegacyScheduleUi(): LegacyScheduleUi | null {
  return importOnce("schedule-ui", readScheduleUi);
}

function readScheduleUi(): LegacyScheduleUi | null {
  const lastActive: [string, number][] = [];
  const views: [string, LegacyScheduleView][] = [];

  for (const key of safeStorage.keys()) {
    if (key.startsWith(KEYS.scheduleLastActivePrefix)) {
      const term = key.slice(KEYS.scheduleLastActivePrefix.length);
      const id = safeStorage.get(key);
      if (TERM_CODE.test(term) && id !== null && SCHEDULE_ID.test(id)) lastActive.push([term, Number(id)]);
    } else if (key.startsWith(KEYS.scheduleViewPrefix)) {
      const [term = "", scheduleId = "", ...rest] = key.slice(KEYS.scheduleViewPrefix.length).split(":");
      const view = parseScheduleView(readJson(key));
      if (TERM_CODE.test(term) && SCHEDULE_ID.test(scheduleId) && rest.length === 0 && view !== null) {
        views.push([scheduleId, view]);
      }
    }
  }

  if (lastActive.length === 0 && views.length === 0) return null;
  return { lastActiveByTerm: Object.fromEntries(lastActive), viewsBySchedule: Object.fromEntries(views) };
}
