import { describe, expect, it } from "vitest";
import { courseDetailResponseSchema, courseSearchResultSchema, seatsResponseSchema } from "@/api/schemas/courses";
import cs479Detail from "@/demo/fixtures/public/course-cs-479-detail.json";
import cs479Seats from "@/demo/fixtures/public/course-cs-479-seats.json";
import health105Detail from "@/demo/fixtures/public/course-health-105-detail.json";
import searchDefault from "@/demo/fixtures/public/search-q-cs-default.json";
import { normalizeCourse, normalizeCourseDetail, normalizeCourseSummary, normalizeLiveSeats } from "./course";

describe("normalizeCourse", () => {
  const [first] = courseSearchResultSchema.parse(searchDefault).results;

  it("renames faculty to subject and treats 0 ratings as none (CO-20)", () => {
    if (first === undefined) throw new Error("The search fixture is empty");
    const course = normalizeCourse({ ...first, rating_easy: 0, faculty: "PACS" });
    expect(course).toMatchObject({ id: first.course_id, subject: "PACS", credits: null, ratings: { easy: null } });
  });

  it("falls back to the subject in the course id, and turns blank text into null", () => {
    expect(
      normalizeCourseSummary({
        course_id: "CS 341",
        title: " ",
        credits: null,
        faculty: null,
        breadth_category: "",
        rating_liked: 4.25,
        rating_easy: null,
        rating_useful: 3,
        review_count: 12,
      }),
    ).toEqual({
      id: "CS 341",
      subject: "CS",
      title: null,
      credits: null,
      breadth: null,
      ratings: { liked: 4.25, easy: null, useful: 3 },
      reviewCount: 12,
    });
  });
});

describe("normalizeCourseDetail", () => {
  const detail = normalizeCourseDetail(courseDetailResponseSchema.parse(cs479Detail));

  it("takes the sections from the top level, where they are (A11)", () => {
    expect(detail.sections).toHaveLength(8);
    expect(detail.sections.every((section) => section.courseId === "CS 479")).toBe(true);
  });

  it("drops the -1 'would take again' and keeps a real percentage (CD-20)", () => {
    const [ayub, orchard] = detail.professors;
    expect(ayub).toMatchObject({ name: "Ali Ayub", rmp: { wouldTakeAgainPercent: null } });
    expect(orchard).toMatchObject({ name: "Jeff Orchard", rmp: { wouldTakeAgainPercent: 71.4 } });
  });

  it("keeps review scores on their 0 to 4 scale and liked as a yes or no (CD-22)", () => {
    expect(detail.reviews[0]).toMatchObject({
      professorName: null,
      liked: true,
      easy: { value: 2, outOf: 4 },
      useful: { value: 4, outOf: 4 },
      clear: null,
      createdAt: new Date(Date.UTC(2025, 11, 1, 21, 39, 46, 631)),
    });
  });

  it("normalises the related courses", () => {
    expect(detail.relatedCourses[0]).toMatchObject({ id: "CS 100", subject: "CS" });
  });

  it("handles a course whose only professor has no RMP retake figure", () => {
    const health = normalizeCourseDetail(courseDetailResponseSchema.parse(health105Detail));
    expect(health.professors.map((professor) => professor.rmp.wouldTakeAgainPercent)).toEqual([null]);
  });
});

describe("normalizeLiveSeats (CD-14)", () => {
  const seats = seatsResponseSchema.parse(cs479Seats);

  it("maps live counts by class number, with the time they were read", () => {
    const live = normalizeLiveSeats(seats);
    expect(live.isLive).toBe(true);
    expect(live.byClassNumber.get(6355)).toEqual({ enrolled: 1, capacity: 25, status: "open", open: 24 });
    expect(live.refreshedAt).toEqual(new Date(Date.UTC(2026, 10, 19, 14, 45, 35, 431)));
  });

  it("ignores the stored copy and an empty live answer", () => {
    for (const raw of [{ ...seats, source: "db" as const }, { ...seats, sections: [] }, { ...seats, source: "unknown" as const }]) {
      expect(normalizeLiveSeats(raw)).toEqual({ byClassNumber: new Map(), isLive: false, refreshedAt: null });
    }
  });
});
