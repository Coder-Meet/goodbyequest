import { describe, expect, it, vi } from "vitest";
import { callApi } from "@/test/api";
import { demoBackend } from "@/test/server";
import {
  rawCourse,
  rawCourseDetail,
  rawCourseProfessor,
  rawProfessorDetail,
  rawSearchResult,
  rawSeats,
  rawSectionsList,
  rawStringError,
  rawSuggestion,
  rawValidationError,
  type RawSection,
} from "../contract";
import { capturedCourses } from "../catalog/fixtures";
import courseNotFound from "../fixtures/public/course-not-found-404.json";
import professorInvalidId from "../fixtures/professor-invalid-id-422.json";
import professorNotFound from "../fixtures/professor-404.json";
import trevorBrown from "../fixtures/public/professor-7243-trevor-brown.json";

const ISO_NOW = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{6})?\+00:00$/;

/** A section without the keys only the reworked backend sends, as production's captures have it. */
function asLive(section: RawSection): RawSection {
  const live = { ...section };
  delete live.term;
  delete live.section_number;
  delete live.meetings;
  return live;
}

describe("GET /api/courses/search", () => {
  it("answers the raw search shape; search results never carry sections", async () => {
    const { status, body } = await callApi("/api/courses/search?q=CS", { token: null });
    expect(status).toBe(200);
    const result = rawSearchResult.parse(body);
    expect(result.results.length).toBe(30);
    expect(result.total).toBeGreaterThan(30);
    expect(result.results.every((course) => course.sections.length === 0)).toBe(true);
  });

  it("puts courses whose id contains the query first, then sorts by title (so CS 744 can lead)", async () => {
    const { results } = rawSearchResult.parse((await callApi("/api/courses/search?q=CS&limit=100", { token: null })).body);
    const firstWithoutId = results.findIndex((course) => !course.course_id.includes("CS"));
    const idMatches = firstWithoutId === -1 ? results : results.slice(0, firstWithoutId);
    expect(idMatches.every((course) => course.course_id.includes("CS"))).toBe(true);
    const titles = idMatches.map((course) => course.title ?? "");
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("keeps untitled courses last when sorting by title either way, as NULLS LAST does", async () => {
    // No catalogue course is untitled, so two are added for this test only.
    const courses = demoBackend.db().catalog.courses;
    const base = courses.get("CS 341");
    if (base === undefined) throw new Error("CS 341 is missing from the catalogue.");
    const withUntitled = new Map([...courses, ["CS 340", { ...base, course_id: "CS 340", title: null }], ["CS 342", { ...base, course_id: "CS 342", title: null }]]);
    vi.spyOn(courses, "values").mockImplementation(() => withUntitled.values());
    const ids = async (sort: string) =>
      rawSearchResult.parse((await callApi(`/api/courses/search?q=CS%2034&sort_by=${sort}`, { token: null })).body).results.map((course) => course.course_id);
    // CS 341 is "Algorithms", CS 346 "Application Development".
    expect(await ids("alpha")).toEqual(["CS 341", "CS 346", "CS 340", "CS 342"]);
    expect(await ids("alpha-desc")).toEqual(["CS 346", "CS 341", "CS 342", "CS 340"]);
  });

  it('reads "cs341" as CS 341, and pages without overlap', async () => {
    expect(rawSearchResult.parse((await callApi("/api/courses/search?q=cs341", { token: null })).body).results[0]?.course_id).toBe("CS 341");
    const page1 = rawSearchResult.parse((await callApi("/api/courses/search?sort_by=reviews&limit=5&offset=0", { token: null })).body);
    const page2 = rawSearchResult.parse((await callApi("/api/courses/search?sort_by=reviews&limit=5&offset=5", { token: null })).body);
    const ids = [...page1.results, ...page2.results].map((course) => course.course_id);
    expect(new Set(ids).size).toBe(10);
    expect(page1.total).toBe(page2.total);
    const counts = [...page1.results, ...page2.results].map((course) => course.review_count);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it("filters by breadth, level, minimum rating on the chosen metric, and what is offered in the term", async () => {
    const { results } = rawSearchResult.parse(
      (await callApi("/api/courses/search?breadth=Humanities&min_rating=4&rating_metric=easy&limit=100", { token: null })).body,
    );
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((course) => course.breadth_category?.includes("Humanities") === true && (course.rating_easy ?? 0) >= 4)).toBe(true);

    const offered = rawSearchResult.parse((await callApi("/api/courses/search?offered_term=true&term=1271&limit=100", { token: null })).body);
    expect(offered.results.map((course) => course.course_id).sort()).toEqual([...capturedCourses.map((course) => course.base.course_id), "CS 135"].sort());

    const level = rawSearchResult.parse((await callApi("/api/courses/search?faculty=MATH&min_level=300&limit=100", { token: null })).body);
    expect(level.results.every((course) => course.faculty === "MATH" && Number(course.course_id.replace(/\D/g, "")) >= 300)).toBe(true);
  });

  it("answers an empty result as total 0", async () => {
    expect((await callApi("/api/courses/search?q=zzzqqqxyz", { token: null })).body).toEqual({ results: [], total: 0 });
  });

  it("answers out-of-range paging with the 422 array detail", async () => {
    const { status, body } = await callApi("/api/courses/search?limit=200&offset=-1", { token: null });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail).toEqual([
      { type: "less_than_equal", loc: ["query", "limit"], msg: "Input should be less than or equal to 100", input: "200", ctx: { le: 100 } },
      { type: "greater_than_equal", loc: ["query", "offset"], msg: "Input should be greater than or equal to 0", input: "-1", ctx: { ge: 0 } },
    ]);
  });
});

describe("GET /api/courses/suggest", () => {
  it("matches the id prefix first, then titles", async () => {
    const { body } = await callApi("/api/courses/suggest?q=cs%203&limit=5", { token: null });
    const suggestions = rawSuggestion.array().parse(body);
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.every((suggestion) => suggestion.course_id.startsWith("CS 3"))).toBe(true);
  });

  it("answers [] without q, and 422 for an empty q", async () => {
    expect((await callApi("/api/courses/suggest", { token: null })).body).toEqual([]);
    const empty = await callApi("/api/courses/suggest?q=", { token: null });
    expect(empty.status).toBe(422);
    expect(rawValidationError.parse(empty.body).detail[0]).toMatchObject({ type: "string_too_short", loc: ["query", "q"], ctx: { min_length: 1 } });
  });
});

describe("GET /api/courses/{id}/sections", () => {
  it("serves every section format: UW's codes after the repair, numeric codes before it, and \"LEC 1\" from the earlier capture", async () => {
    const econ = rawSectionsList.parse((await callApi("/api/courses/ECON%20101/sections?term=1271", { token: null })).body);
    expect(econ.sections.map((section) => section.section_code)).toEqual(["LEC 001", "LEC 002", "LEC 003", "LEC 081", "LEC 082", "TST 101", "TST 102"]);
    expect(econ.sections.find((section) => section.id === 3105)).toMatchObject({ component: "LEC", day_pattern: "MW", start_time: "14:30" });
    const cs135 = rawSectionsList.parse((await callApi("/api/courses/CS%20135/sections?term=1275", { token: null })).body);
    expect(cs135.sections[0]).toMatchObject({ section_code: "LEC 1", component: "LEC" });
    demoBackend.reset("sparse");
    const sparse = rawSectionsList.parse((await callApi("/api/courses/ECON%20101/sections?term=1271", { token: null })).body);
    expect(sparse.sections.map((section) => section.section_code)).toEqual(["1", "101", "102", "2", "3", "81", "82"]);
    expect(sparse.sections.map((section) => section.component)).toEqual(["1", "101", "102", "2", "3", "81", "82"]);
  });

  it('keeps the sparse capture\'s quirks: days without times, "R" and "TR" for Thursday, online rows without days', async () => {
    demoBackend.reset("sparse");
    const { sections } = rawSectionsList.parse((await callApi("/api/courses/ECON%20101/sections", { token: null })).body);
    expect(sections.find((section) => section.id === 3104)).toMatchObject({ day_pattern: "MW", start_time: null, end_time: null });
    expect(sections.map((section) => section.day_pattern)).toEqual(expect.arrayContaining(["R", "TR", null]));
  });

  it("sends the reworked backend's keys: the term, how fresh the rows are, and each section's term, number and meeting", async () => {
    const list = rawSectionsList.parse((await callApi("/api/courses/CS%20341/sections?term=1271", { token: null })).body);
    expect(list).toMatchObject({ term: "1271", status: "current" });
    const lecture = list.sections.find((section) => section.section_code === "LEC 001");
    expect(lecture).toMatchObject({ term: "1271", section_number: 1 });
    expect(lecture?.meetings).toEqual([
      { day_pattern: lecture?.day_pattern, start_time: lecture?.start_time, end_time: lecture?.end_time, date_start: lecture?.date_start, date_end: lecture?.date_end, location: lecture?.location },
    ]);
    const seats = rawSeats.parse((await callApi("/api/courses/CS%20341/seats?term=1271", { token: null })).body);
    expect(seats).toMatchObject({ term: "1271", status: "current" });
  });

  it("reports the data's age and the response time (in Python's format) while the term has rows", async () => {
    const { data_age_seconds, last_refreshed } = rawSectionsList.parse((await callApi("/api/courses/CS%20479/sections", { token: null })).body);
    expect(data_age_seconds).toBe(0.3);
    expect(last_refreshed).toMatch(ISO_NOW);
  });

  it("answers an unknown course with no sections and null freshness, not 404", async () => {
    const { status, body } = await callApi("/api/courses/FR%20424A/sections", { token: null });
    expect(status).toBe(200);
    expect(body).toEqual({ sections: [], data_age_seconds: null, last_refreshed: null, term: "1271", status: "current" });
  });

  it("answers a course the term does not offer with no sections (BE-04, fixed 2026-11-19)", async () => {
    const { body } = await callApi("/api/courses/ECON%20424/sections?term=1271", { token: null });
    expect(rawSectionsList.parse(body)).toEqual({ sections: [], data_age_seconds: null, last_refreshed: null, term: "1271", status: "current" });
  });

  it("answers each term with its own sections: CS 135 in Winter 2027 as captured, in Spring 2027 as invented", async () => {
    const winter = rawSectionsList.parse((await callApi("/api/courses/CS%20135/sections?term=1271", { token: null })).body);
    expect(winter.sections.map((section) => [section.id, section.section_code])).toEqual([
      [5757, "LEC 001"],
      [5760, "TST 201"],
      [5758, "TUT 101"],
      [5759, "TUT 102"],
    ]);
    const spring = rawSectionsList.parse((await callApi("/api/courses/CS%20135/sections?term=1275", { token: null })).body);
    expect(spring.sections.map((section) => section.section_code)).toEqual(["LEC 1", "TST 201", "TUT 101", "TUT 102"]);
  });

  it("trims and upper-cases the course id, as the backend does", async () => {
    const { sections } = rawSectionsList.parse((await callApi("/api/courses/%20cs%20341/sections", { token: null })).body);
    expect(sections).toHaveLength(9);
  });
});

describe("GET /api/courses/{id}/seats", () => {
  it("answers live seats in UW's order, with a seat count above capacity left alone", async () => {
    const seats = rawSeats.parse((await callApi("/api/courses/CS%20341/seats", { token: null })).body);
    expect(seats).toMatchObject({ course_id: "CS 341", source: "live", data_age_seconds: 0 });
    expect(seats.sections.map((seat) => seat.class_number)).toEqual(capturedCourses[0]?.seats.sections.map((seat) => seat.class_number));
  });

  it("sends null waitlist fields, as the reworked backend always does (UW publishes none)", async () => {
    const seats = rawSeats.parse((await callApi("/api/courses/CS%20341/seats", { token: null })).body);
    expect(seats.sections.length).toBeGreaterThan(0);
    expect(seats.sections.every((seat) => seat.waitlist === null && seat.waitlist_capacity === null)).toBe(true);
  });

  it('answers a course with no rows in the term from "db": empty, never from an older term', async () => {
    const seats = rawSeats.parse((await callApi("/api/courses/ECON%20424/seats?term=1271", { token: null })).body);
    expect(seats).toMatchObject({ course_id: "ECON 424", sections: [], source: "db", data_age_seconds: null });
    expect(seats.last_refreshed).toMatch(ISO_NOW);
  });

  it("reads an empty ?term= as none, as the backend's `term or settings.term_code` does", async () => {
    const seats = rawSeats.parse((await callApi("/api/courses/CS%20341/seats?term=", { token: null })).body);
    expect(seats).toMatchObject({ source: "live" });
    expect(seats.sections).toHaveLength(capturedCourses[0]?.seats.sections.length ?? -1);
  });
});

describe("GET /api/courses/{id} and /detail", () => {
  it("answers the base course with its sections", async () => {
    const course = rawCourse.parse((await callApi("/api/courses/BET%20210", { token: null })).body);
    expect(course.sections).toHaveLength(1);
    expect(course.credits).toBeNull();
  });

  it("answers 404 with the string detail the backend sends", async () => {
    const { status, body } = await callApi("/api/courses/fake%20999", { token: null });
    expect(status).toBe(404);
    expect(body).toEqual(courseNotFound);
    const detail = await callApi("/api/courses/FAKE%20999/detail", { token: null });
    expect(detail.status).toBe(404);
    expect(rawStringError.parse(detail.body)).toEqual(courseNotFound);
  });

  it("keeps sections top-level only, the -1 sentinel, and 'related' as the subject's first eight ids", async () => {
    const detail = rawCourseDetail.parse((await callApi("/api/courses/CS%20479/detail", { token: null })).body);
    expect(detail.course.sections).toEqual([]);
    // CS 479 after the repair: three lectures and a test (the morning capture had each twice).
    expect(detail.sections).toHaveLength(4);
    expect(detail.professors.find((professor) => professor.name === "Ali Ayub")?.rmp_would_take_again).toBe(-1);
    expect(detail.related_courses.map((course) => course.course_id)).toEqual(["CS 100", "CS 102W", "CS 104W", "CS 105", "CS 106", "CS 114", "CS 115", "CS 116"]);
  });

  it("serves a course without a captured page with empty professors and reviews", async () => {
    const detail = rawCourseDetail.parse((await callApi("/api/courses/CS%20744/detail", { token: null })).body);
    expect(detail).toMatchObject({ professors: [], reviews: [], sections: [] });
  });

  it("serves the second professor list, which disagrees with the detail's (A10)", async () => {
    const list = rawCourseProfessor.array().parse((await callApi("/api/courses/CS%20341/professors", { token: null })).body);
    const detail = rawCourseDetail.parse((await callApi("/api/courses/CS%20341/detail", { token: null })).body);
    expect(list).toHaveLength(6);
    expect(detail.professors).toHaveLength(5);
    expect((await callApi("/api/courses/NOPE%20100/professors", { token: null })).body).toEqual([]);
  });
});

describe("GET /api/professors/{id}", () => {
  it("serves a captured professor exactly", async () => {
    expect(rawProfessorDetail.parse((await callApi("/api/professors/7243", { token: null })).body)).toEqual(trevorBrown);
  });

  it("answers 404 and the 422 int_parsing array exactly as captured", async () => {
    const missing = await callApi("/api/professors/1", { token: null });
    expect([missing.status, missing.body]).toEqual([404, professorNotFound]);
    const invalid = await callApi("/api/professors/NaN", { token: null });
    expect([invalid.status, invalid.body]).toEqual([422, professorInvalidId]);
  });
});

describe("a term other than the server default (?term=1275, where CS 135 is offered)", () => {
  const SPRING_2027 = { date_start: "2027-05-03", date_end: "2027-08-02" };
  const datesOf = (sections: readonly { section_code: string | null; date_start: string | null; date_end: string | null }[]) =>
    sections.map(({ section_code, date_start, date_end }) => [section_code, date_start, date_end]);
  const spring2027Dates = [
    ["LEC 1", SPRING_2027.date_start, SPRING_2027.date_end],
    ["TST 201", "2027-06-14", "2027-06-14"],
    ["TUT 101", SPRING_2027.date_start, SPRING_2027.date_end],
    ["TUT 102", SPRING_2027.date_start, SPRING_2027.date_end],
  ];

  it("serves that term's sections, with their freshness", async () => {
    const list = rawSectionsList.parse((await callApi("/api/courses/CS%20135/sections?term=1275", { token: null })).body);
    expect(datesOf(list.sections)).toEqual(spring2027Dates);
    expect(list.data_age_seconds).toBe(0.3);
    expect(list.last_refreshed).toMatch(ISO_NOW);
  });

  it("serves that term's live seats", async () => {
    const seats = rawSeats.parse((await callApi("/api/courses/CS%20135/seats?term=1275", { token: null })).body);
    expect(seats).toMatchObject({ course_id: "CS 135", source: "live", data_age_seconds: 0 });
    expect(seats.sections.map((seat) => seat.class_number)).toEqual([5956, 5957, 5958, 5959]);
  });

  it("puts that term's sections on the base course and the detail page", async () => {
    const base = rawCourse.parse((await callApi("/api/courses/CS%20135?term=1275", { token: null })).body);
    expect(datesOf(base.sections)).toEqual(spring2027Dates);
    const detail = rawCourseDetail.parse((await callApi("/api/courses/CS%20135/detail?term=1275", { token: null })).body);
    expect(datesOf(detail.sections)).toEqual(spring2027Dates);
  });

  it("searches what that term offers", async () => {
    const offered = rawSearchResult.parse((await callApi("/api/courses/search?offered_term=true&term=1275&limit=100", { token: null })).body);
    expect(offered.results.map((course) => course.course_id)).toEqual(["CS 135"]);
    expect(offered.total).toBe(1);
  });
});

describe("in the sparse scenario", () => {
  it("never answers a term with an older term's sections: CS 135 is only in the inactive Winter 2026 there", async () => {
    demoBackend.reset("sparse");
    const { body } = await callApi("/api/courses/CS%20135/sections?term=1271", { token: null });
    expect(rawSectionsList.parse(body)).toEqual({ sections: [], data_age_seconds: null, last_refreshed: null, term: "1271", status: "current" });
    const older = rawSectionsList.parse((await callApi("/api/courses/CS%20135/sections?term=1261", { token: null })).body);
    expect(older.sections.map((section) => section.section_code)).toEqual(["LEC 1", "TST 201", "TUT 101", "TUT 102"]);
  });

  it("every captured course answers exactly what production returned, plus the reworked backend's keys", async () => {
    demoBackend.reset("sparse");
    for (const captured of capturedCourses) {
      const id = encodeURIComponent(captured.base.course_id);
      const sections = rawSectionsList.parse((await callApi(`/api/courses/${id}/sections?term=1271`, { token: null })).body);
      expect(sections.sections.map(asLive)).toEqual(captured.sections.sections);
      const { term, sections_status, ...detail } = rawCourseDetail.parse((await callApi(`/api/courses/${id}/detail?term=1271`, { token: null })).body);
      expect([term, sections_status]).toEqual(["1271", "current"]);
      expect({ ...detail, sections: detail.sections.map(asLive) }).toEqual(captured.detail);
      const base = rawCourse.parse((await callApi(`/api/courses/${id}?term=1271`, { token: null })).body);
      expect({ ...base, sections: base.sections.map(asLive) }).toEqual(captured.base);
    }
  });
});
