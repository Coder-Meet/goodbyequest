import { describe, expect, it } from "vitest";
import { normalizeSection, type RawSectionFields } from "@/domain/section";
import { CAPTURE, CS479, planAfterSwap, planBeforeSwap, SECTIONS, sectionByClass, sectionsOfCourse, SWAP, WATCHED } from "./snapshot";
import bet210 from "@/demo/fixtures/live/course-bet-210-sections.json";
import cs341 from "@/demo/fixtures/live/course-cs-341-sections.json";
import cs479Base from "@/demo/fixtures/live/course-cs-479-base.json";
import cs479 from "@/demo/fixtures/live/course-cs-479-sections.json";
import econ101 from "@/demo/fixtures/live/course-econ-101-sections.json";
import math135 from "@/demo/fixtures/live/course-math-135-sections.json";
import catalogue from "@/demo/fixtures/live/search-all-sort-reviews-page1-limit5-offset0.json";
import terms from "@/demo/fixtures/live/terms.json";
import { conflictsOf, sectionName } from "./week";

// The live API's answers on 19 Nov 2026, as the demo serves them (src/demo/fixtures/live/).
const captured: (RawSectionFields & { id: number })[] = [cs341, cs479, math135, econ101, bet210].flatMap((file) => file.sections);

describe("the landing snapshot (LA-12: the page prints real data)", () => {
  it.each(SECTIONS.map((section) => [section.classNumber, section] as const))(
    "prints class %i the way the data layer reads the 19 Nov capture",
    (classNumber, section) => {
      const raw = captured.find((candidate) => candidate.id === classNumber);
      if (raw === undefined) throw new Error(`Class ${classNumber} is not in the capture.`);
      const app = normalizeSection(raw.id, raw);
      expect(section).toEqual({
        classNumber: app.classNumber,
        courseId: app.courseId,
        label: app.label,
        type: app.type,
        days: app.days,
        time: app.time,
        seats: { enrolled: app.seats.enrolled, capacity: app.seats.capacity, status: app.seats.status },
      });
      // The page prints a section with no time as online (the hero's shelf, the course row).
      expect(section.time === null).toBe(app.location.kind === "online");
      // Rooms and instructors are not posted for any of them, which is why the page prints neither.
      expect(app.instructor).toBeNull();
      expect(app.location.kind).not.toBe("room");
    },
  );

  it("names the term, the date and the catalogue the capture holds", () => {
    expect(terms.terms.map((term) => term.label)).toEqual([CAPTURE.term]);
    expect(catalogue.total).toBe(CAPTURE.catalogueSize);
  });

  it("prints CS 479's row as the catalogue had it", () => {
    expect(cs479Base).toMatchObject({
      course_id: CS479.courseId,
      title: CS479.title,
      rating_liked: CS479.ratings.liked,
      rating_easy: CS479.ratings.easy,
      rating_useful: CS479.ratings.useful,
      review_count: CS479.reviews,
    });
    expect(cs479Base.description.startsWith(CS479.description)).toBe(true);
  });

  it("holds every section of the two courses whose rows it prints", () => {
    expect(sectionsOfCourse("CS 479").map((section) => section.classNumber)).toEqual(cs479.sections.map((raw) => raw.id));
    expect(sectionsOfCourse("CS 341").map((section) => section.classNumber).sort()).toEqual(
      cs341.sections.map((raw) => raw.id).sort(),
    );
  });

  it("refuses a class number it does not hold", () => {
    expect(() => sectionByClass(1)).toThrow("The landing snapshot has no class 1.");
  });
});

describe("Plan A, as the page tells it", () => {
  it("has one conflict before the swap: CS 479 LEC 003 and MATH 135 TUT 101 on Monday", () => {
    const conflicts = conflictsOf(planBeforeSwap());
    expect(conflicts.map(({ first, second, day }) => [sectionName(first.section), sectionName(second.section), day])).toEqual([
      ["CS 479 LEC 003", "MATH 135 TUT 101", 1],
    ]);
  });

  it("has none after the swap, which trades LEC 003 for LEC 001", () => {
    expect(sectionName(sectionByClass(SWAP.from))).toBe("CS 479 LEC 003");
    expect(sectionName(sectionByClass(SWAP.to))).toBe("CS 479 LEC 001");
    expect(conflictsOf(planAfterSwap())).toEqual([]);
  });

  it("ends with seven class numbers: five with room and two full ones, the swap’s target and the watched one", () => {
    const plan = planAfterSwap();
    const full = plan.filter((section) => section.seats.status === "full").map((section) => section.classNumber);
    expect(plan).toHaveLength(7);
    expect(full.sort()).toEqual([WATCHED, SWAP.to].sort());
  });
});
