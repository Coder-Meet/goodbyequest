/**
 * Real sections for the kit's tests and harness: the captures of 19 Nov 2026 (Winter 2027 in UW's
 * canonical form, "LEC 001"), the earlier capture's "LEC 1" form, and the pre-repair numeric form
 * ("101"). All of them go through the data layer's own normaliser, as every page's sections do.
 */
import type { Schedule, ScheduleEntry } from "@/domain/schedule";
import { toSeats } from "@/domain/seats";
import { normalizeSection, type RawSectionFields, type Section } from "@/domain/section";
import type { WatchlistItem } from "@/domain/watchlist";
import bet210 from "./fixtures/course-bet-210-sections.json";
import cs135Earlier from "./fixtures/course-sections-cs135-earlier.json";
import cs341 from "./fixtures/course-cs-341-sections.json";
import cs341Numeric from "./fixtures/course-cs-341-sections-numeric.json";
import cs479 from "./fixtures/course-cs-479-sections.json";
import econ101 from "./fixtures/course-econ-101-sections.json";
import health105 from "./fixtures/course-health-105-sections.json";
import math135 from "./fixtures/course-math-135-sections.json";

interface RawSectionsFile {
  sections: (RawSectionFields & { id: number })[];
}

const toSections = (file: RawSectionsFile): Section[] => file.sections.map((raw) => normalizeSection(raw.id, raw));

export const live = {
  cs341: toSections(cs341),
  cs479: toSections(cs479),
  math135: toSections(math135),
  econ101: toSections(econ101),
  bet210: toSections(bet210),
  health105: toSections(health105),
};

/** CS 135 in Winter 2026, captured before the repair: "LEC 1", instructors, an over-enrolled lecture. */
export const earlierCs135 = toSections(cs135Earlier);

/** CS 341 as production served Winter 2027 before the repair: section codes "1", "101", no dates. */
export const numericCs341 = toSections(cs341Numeric);

const all = [...Object.values(live).flat(), ...earlierCs135];

/** A captured section by class number. Throws for one the captures do not hold. */
export function section(classNumber: number): Section {
  const found = all.find((candidate) => candidate.classNumber === classNumber);
  if (found === undefined) throw new Error(`No captured section ${classNumber}`);
  return found;
}

/** A copy of a section with other seat numbers, read by the data layer's own seat rule. */
export function withSeats(base: Section, enrolled: number, capacity: number): Section {
  return { ...base, seats: toSeats(enrolled, capacity) };
}

/**
 * Plan A of the design, from the live sections: CS 341 LEC 001 and TUT 101, CS 479 LEC 003,
 * MATH 135 LEC 001 and TUT 101, ECON 101 LEC 002 and BET 210 LEC 081 (online). CS 479 LEC 003 and
 * MATH 135 TUT 101 meet together on Monday at 16:00: conflict 01.
 */
export const PLAN_A_CLASS_NUMBERS = [5607, 5997, 8503, 5646, 6247, 3105, 4904] as const;

export function schedule(id: number, name: string, classNumbers: readonly number[], termCode = "1271"): Schedule {
  const entries: ScheduleEntry[] = classNumbers.map((classNumber, index) => ({
    rowId: id * 100 + index,
    courseTitle: null,
    credits: null,
    section: section(classNumber),
  }));
  return { id, name, termCode, entries, totalCredits: 0, conflicts: [], warnings: [], commutes: [] };
}

export function watched(id: number, classNumber: number, alert: WatchlistItem["alert"], lastNotifiedAt: Date | null = null): WatchlistItem {
  return { id, courseTitle: null, section: section(classNumber), alert, lastNotifiedAt };
}
