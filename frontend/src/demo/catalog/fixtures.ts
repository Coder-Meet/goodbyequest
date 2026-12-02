import type { z } from "zod";
import {
  rawCourse,
  rawCourseDetail,
  rawCourseProfessor,
  rawHealth,
  rawProfessorDetail,
  rawSearchResult,
  rawSeats,
  rawSectionsList,
  rawTerms,
} from "../contract";
import cs135Detail from "../fixtures/course-detail-cs135.json";
import cs135Seats from "../fixtures/course-seats-cs135.json";
import cs135Sections from "../fixtures/course-sections-cs135.json";
import legacySearchDefault from "../fixtures/courses-search-default.json";
import legacySearchFiltered from "../fixtures/courses-search-filtered.json";
import legacySearchCs135 from "../fixtures/courses-search-q-cs135.json";
import professor6163 from "../fixtures/professor-6163.json";
import bet210Base from "../fixtures/public/course-bet-210-base.json";
import bet210Detail from "../fixtures/public/course-bet-210-detail.json";
import bet210Professors from "../fixtures/public/course-bet-210-professors.json";
import bet210Seats from "../fixtures/public/course-bet-210-seats.json";
import bet210Sections from "../fixtures/public/course-bet-210-sections.json";
import cs341Base from "../fixtures/public/course-cs-341-base.json";
import cs341Detail from "../fixtures/public/course-cs-341-detail.json";
import cs341Professors from "../fixtures/public/course-cs-341-professors.json";
import cs341Seats from "../fixtures/public/course-cs-341-seats.json";
import cs341Sections from "../fixtures/public/course-cs-341-sections.json";
import cs479Base from "../fixtures/public/course-cs-479-base.json";
import cs479Detail from "../fixtures/public/course-cs-479-detail.json";
import cs479Professors from "../fixtures/public/course-cs-479-professors.json";
import cs479Seats from "../fixtures/public/course-cs-479-seats.json";
import cs479Sections from "../fixtures/public/course-cs-479-sections.json";
import econ101Base from "../fixtures/public/course-econ-101-base.json";
import econ101Detail from "../fixtures/public/course-econ-101-detail.json";
import econ101Professors from "../fixtures/public/course-econ-101-professors.json";
import econ101Seats from "../fixtures/public/course-econ-101-seats.json";
import econ101Sections from "../fixtures/public/course-econ-101-sections.json";
import health105Base from "../fixtures/public/course-health-105-base.json";
import health105Detail from "../fixtures/public/course-health-105-detail.json";
import health105Professors from "../fixtures/public/course-health-105-professors.json";
import health105Seats from "../fixtures/public/course-health-105-seats.json";
import health105Sections from "../fixtures/public/course-health-105-sections.json";
import math135Base from "../fixtures/public/course-math-135-base.json";
import math135Detail from "../fixtures/public/course-math-135-detail.json";
import math135Professors from "../fixtures/public/course-math-135-professors.json";
import math135Seats from "../fixtures/public/course-math-135-seats.json";
import math135Sections from "../fixtures/public/course-math-135-sections.json";
import bet210LiveSeats from "../fixtures/live/course-bet-210-seats.json";
import bet210LiveSections from "../fixtures/live/course-bet-210-sections.json";
import cs135LiveSections from "../fixtures/live/course-cs-135-sections.json";
import cs341LiveSeats from "../fixtures/live/course-cs-341-seats.json";
import cs341LiveSections from "../fixtures/live/course-cs-341-sections.json";
import cs479LiveSeats from "../fixtures/live/course-cs-479-seats.json";
import cs479LiveSections from "../fixtures/live/course-cs-479-sections.json";
import econ101LiveSeats from "../fixtures/live/course-econ-101-seats.json";
import econ101LiveSections from "../fixtures/live/course-econ-101-sections.json";
import health105LiveSeats from "../fixtures/live/course-health-105-seats.json";
import health105LiveSections from "../fixtures/live/course-health-105-sections.json";
import math135LiveSeats from "../fixtures/live/course-math-135-seats.json";
import math135LiveSections from "../fixtures/live/course-math-135-sections.json";
import reworkedHealthJson from "../fixtures/reworked/health.json";
import professor11983 from "../fixtures/public/professor-11983-unknown.json";
import professor2209 from "../fixtures/public/professor-2209-doug-sparkes.json";
import professor7243 from "../fixtures/public/professor-7243-trevor-brown.json";
import searchReviewsPage1 from "../fixtures/public/search-all-sort-reviews-page1-limit5-offset0.json";
import searchReviewsPage2 from "../fixtures/public/search-all-sort-reviews-page2-limit5-offset5.json";
import searchHumanities from "../fixtures/public/search-breadth-humanities-minrating4-easy.json";
import searchMath from "../fixtures/public/search-faculty-math-level300-offered-sort-code.json";
import searchCs from "../fixtures/public/search-q-cs-default.json";
import searchMachineLearning from "../fixtures/public/search-q-machine-learning-sort-rating.json";
import termsJson from "../fixtures/public/terms.json";

function parseFixture<Output>(schema: z.ZodType<Output, z.ZodTypeDef, unknown>, data: unknown, name: string): Output {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Demo fixture ${name} does not match the API contract at ${issue?.path.join(".") ?? "?"}: ${issue?.message ?? ""}`);
  }
  return result.data;
}

/** Everything captured about one course in term 1271 (fixtures/public/course-<slug>-*.json). */
interface CapturedCourse {
  base: z.infer<typeof rawCourse>;
  detail: z.infer<typeof rawCourseDetail>;
  sections: z.infer<typeof rawSectionsList>;
  seats: z.infer<typeof rawSeats>;
  professors: z.infer<typeof rawCourseProfessor>[];
}

function captured(slug: string, files: { base: unknown; detail: unknown; sections: unknown; seats: unknown; professors: unknown }): CapturedCourse {
  return {
    base: parseFixture(rawCourse, files.base, `course-${slug}-base`),
    detail: parseFixture(rawCourseDetail, files.detail, `course-${slug}-detail`),
    sections: parseFixture(rawSectionsList, files.sections, `course-${slug}-sections`),
    seats: parseFixture(rawSeats, files.seats, `course-${slug}-seats`),
    professors: parseFixture(rawCourseProfessor.array(), files.professors, `course-${slug}-professors`),
  };
}

/**
 * The six courses captured from production for term 1271 on the morning of 2026-11-19, before the
 * backend's repair (numeric section codes, no dates), in the order the fixture index lists them.
 */
export const capturedCourses: readonly CapturedCourse[] = [
  captured("cs-341", { base: cs341Base, detail: cs341Detail, sections: cs341Sections, seats: cs341Seats, professors: cs341Professors }),
  captured("cs-479", { base: cs479Base, detail: cs479Detail, sections: cs479Sections, seats: cs479Seats, professors: cs479Professors }),
  captured("math-135", { base: math135Base, detail: math135Detail, sections: math135Sections, seats: math135Seats, professors: math135Professors }),
  captured("econ-101", { base: econ101Base, detail: econ101Detail, sections: econ101Sections, seats: econ101Seats, professors: econ101Professors }),
  captured("bet-210", { base: bet210Base, detail: bet210Detail, sections: bet210Sections, seats: bet210Seats, professors: bet210Professors }),
  captured("health-105", { base: health105Base, detail: health105Detail, sections: health105Sections, seats: health105Seats, professors: health105Professors }),
];

/** One course's sections and seats in term 1271, as production returned them (fixtures/live/course-<slug>-*.json). */
function liveOffering(slug: string, files: { sections: unknown; seats: unknown }) {
  return {
    sections: parseFixture(rawSectionsList, files.sections, `live/course-${slug}-sections`).sections,
    seats: parseFixture(rawSeats, files.seats, `live/course-${slug}-seats`).sections,
  };
}

/**
 * The same six courses on the evening of 2026-11-19, after the backend's term-1271 repair: codes in
 * UW's form ("LEC 001", "TUT 101"), real days, times and dates, and rooms and instructors not posted
 * yet ("UW U", "TBA"), which is the normal Winter 2027 case. Keyed by course; only the sections and
 * seats changed between the two captures (the course rows, pages and people are the same).
 */
export const liveOfferings: ReadonlyMap<string, ReturnType<typeof liveOffering>> = new Map([
  ["CS 341", liveOffering("cs-341", { sections: cs341LiveSections, seats: cs341LiveSeats })],
  ["CS 479", liveOffering("cs-479", { sections: cs479LiveSections, seats: cs479LiveSeats })],
  ["MATH 135", liveOffering("math-135", { sections: math135LiveSections, seats: math135LiveSeats })],
  ["ECON 101", liveOffering("econ-101", { sections: econ101LiveSections, seats: econ101LiveSeats })],
  ["BET 210", liveOffering("bet-210", { sections: bet210LiveSections, seats: bet210LiveSeats })],
  ["HEALTH 105", liveOffering("health-105", { sections: health105LiveSections, seats: health105LiveSeats })],
]);

/**
 * CS 135's term-1271 sections from the same evening capture. Its seats were not captured, so its
 * seat list repeats the counts the sections list gave at that moment (the backend's "db" numbers).
 */
export const liveCs135: ReturnType<typeof liveOffering> = (() => {
  const sections = parseFixture(rawSectionsList, cs135LiveSections, "live/course-cs-135-sections").sections;
  const seats = sections.map((section) => ({
    class_number: section.id,
    enrolled: section.seats_current,
    capacity: section.seats_capacity,
    waitlist: 0,
    waitlist_capacity: 0,
    is_closed: section.is_closed,
  }));
  return { sections, seats };
})();

/**
 * CS 135 from the earlier capture: the "LEC 1" section format, real instructors and dates. Its
 * dates (January to April 2026) show it is Winter 2026 (term 1261) data.
 */
export const cs135 = {
  detail: parseFixture(rawCourseDetail, cs135Detail, "course-detail-cs135"),
  sections: parseFixture(rawSectionsList, cs135Sections, "course-sections-cs135"),
  seats: parseFixture(rawSeats, cs135Seats, "course-seats-cs135"),
};

/** Every search page captured, newest capture first; together they make the demo's course catalogue. */
export const searchResults: readonly z.infer<typeof rawSearchResult>[] = [
  parseFixture(rawSearchResult, searchCs, "search-q-cs-default"),
  parseFixture(rawSearchResult, searchMachineLearning, "search-q-machine-learning-sort-rating"),
  parseFixture(rawSearchResult, searchMath, "search-faculty-math-level300-offered-sort-code"),
  parseFixture(rawSearchResult, searchHumanities, "search-breadth-humanities-minrating4-easy"),
  parseFixture(rawSearchResult, searchReviewsPage1, "search-all-sort-reviews-page1-limit5-offset0"),
  parseFixture(rawSearchResult, searchReviewsPage2, "search-all-sort-reviews-page2-limit5-offset5"),
  parseFixture(rawSearchResult, legacySearchDefault, "courses-search-default"),
  parseFixture(rawSearchResult, legacySearchFiltered, "courses-search-filtered"),
  parseFixture(rawSearchResult, legacySearchCs135, "courses-search-q-cs135"),
];

export const capturedProfessors: readonly z.infer<typeof rawProfessorDetail>[] = [
  parseFixture(rawProfessorDetail, professor7243, "professor-7243-trevor-brown"),
  parseFixture(rawProfessorDetail, professor2209, "professor-2209-doug-sparkes"),
  parseFixture(rawProfessorDetail, professor11983, "professor-11983-unknown"),
  parseFixture(rawProfessorDetail, professor6163, "professor-6163"),
];

export const capturedTerms = parseFixture(rawTerms, termsJson, "terms");

/** GET /health from the reworked backend (rehearsal, 2026-11-27): `live_keys` instead of the per-key map, and `clerk_keys`. */
export const reworkedHealth = parseFixture(rawHealth, reworkedHealthJson, "reworked/health");
