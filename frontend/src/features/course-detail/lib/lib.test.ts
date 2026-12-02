import { describe, expect, it } from "vitest";
import { normalizeCourseProfessor } from "@/domain/professor";
import type { Schedule } from "@/domain/schedule";
import { normalizeSection, type Section } from "@/domain/section";
import { toActivePlan } from "@/features/course-kit";
import { buildSection } from "@/test/factories";
import type { RawSection } from "@/demo/contract";
import { courseIdFromParam } from "./courseId";
import { loadFailureSentence } from "./loadFailure";
import { FIELD_ROWS, meetingLattice } from "./meetingField";
import { placementOf } from "./placement";
import { courseTeachers, rmpParts } from "./professors";
import { requirementsOf } from "./requirements";
import { classDates, classDatesSentence, typeCounts, unpostedSentence } from "./sectionFacts";
import { countWord } from "./words";

const section = (overrides: Partial<RawSection>): Section => {
  const raw = buildSection(overrides);
  return normalizeSection(raw.id, raw);
};

describe("courseIdFromParam", () => {
  it.each([
    ["CS 341", "CS 341"],
    ["cs 135", "CS 135"],
    ["  cs   135 ", "CS 135"],
    ["cs135", "CS 135"],
    ["ece457c", "ECE 457C"],
    ["CHINA 180R", "CHINA 180R"],
    ["PD 1", "PD 1"],
  ])("reads %j as %j (CD-25)", (param, expected) => {
    expect(courseIdFromParam(param)).toBe(expected);
  });

  it("keeps a code holding % as it is, decoded once by the router and never again (CD-26)", () => {
    expect(courseIdFromParam("100%")).toBe("100%");
    expect(courseIdFromParam("%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("names nothing for an empty or blank address", () => {
    expect(courseIdFromParam(undefined)).toBeNull();
    expect(courseIdFromParam("")).toBeNull();
    expect(courseIdFromParam("   ")).toBeNull();
  });
});

describe("requirementsOf (CD-11)", () => {
  const course = (prerequisites: string | null, corequisites: string | null = null, antirequisites: string | null = null) => ({
    prerequisites,
    corequisites,
    antirequisites,
  });

  it("splits the calendar paragraph the backend puts in prerequisites into its own labels", () => {
    const text =
      "Prereq: CS 240 or 240E; One of CS 245, 245E, SE 212; MATH 239 or MATH 249; One of STAT 206, STAT 230, STAT 240; Honours Computer Science, Honours Data Science (BCS, BMath), BCFM, BSE students only. Antireq: CS 231, ECE 406";
    expect(requirementsOf(course(text))).toEqual([
      {
        kind: "prerequisites",
        label: "Prerequisites",
        text: "CS 240 or 240E; One of CS 245, 245E, SE 212; MATH 239 or MATH 249; One of STAT 206, STAT 230, STAT 240; Honours Computer Science, Honours Data Science (BCS, BMath), BCFM, BSE students only.",
      },
      { kind: "antirequisites", label: "Antirequisites", text: "CS 231, ECE 406" },
    ]);
  });

  it("puts each kind in the calendar’s order, whatever field it came in, and reads the long forms", () => {
    expect(requirementsOf(course("Antireq: ECON 101; Prerequisite: MATH 135. Coreq: STAT 230")).map((requirement) => requirement.label)).toEqual([
      "Prerequisites",
      "Corequisites",
      "Antirequisites",
    ]);
  });

  it("shows text without a marker under its own field’s label, and the same text found twice once", () => {
    expect(requirementsOf(course(null, "MATH 137", "Antireq: CS 231"))).toEqual([
      { kind: "corequisites", label: "Corequisites", text: "MATH 137" },
      { kind: "antirequisites", label: "Antirequisites", text: "CS 231" },
    ]);
    expect(requirementsOf(course("Prereq: CS 136. Antireq: CS 231", null, "CS 231"))).toEqual([
      { kind: "prerequisites", label: "Prerequisites", text: "CS 136." },
      { kind: "antirequisites", label: "Antirequisites", text: "CS 231" },
    ]);
  });

  it("has nothing when every field is empty or holds only a marker", () => {
    expect(requirementsOf(course(null))).toEqual([]);
    expect(requirementsOf(course("Prereq: ", null, "Antireq:"))).toEqual([]);
  });
});

describe("meetingLattice", () => {
  it("lights each half hour a section meets in, on its own weekdays only", () => {
    const lattice = meetingLattice([section({ id: 1, day_pattern: "TTh", start_time: "10:00", end_time: "11:20" })]);
    expect(lattice).toHaveLength(FIELD_ROWS);
    // 10:00 is row 4 (08:00 + 4 half hours); 11:20 ends inside the 11:00 row, so rows 4 to 6 are lit.
    const lit = lattice.flatMap((cells, row) => cells.flatMap((ids, column) => (ids.length > 0 ? [`${row}:${column}`] : [])));
    expect(lit).toEqual(["4:1", "4:3", "5:1", "5:3", "6:1", "6:3"]);
  });

  it("lets two sections share a cell, and draws nothing for a section with no set time or a weekend meeting", () => {
    const lattice = meetingLattice([
      section({ id: 1, day_pattern: "M", start_time: "08:00", end_time: "08:30" }),
      section({ id: 2, day_pattern: "M", start_time: "08:00", end_time: "08:50" }),
      section({ id: 3, day_pattern: "M", start_time: null, end_time: null }),
      section({ id: 4, day_pattern: "S", start_time: "09:00", end_time: "10:00" }),
    ]);
    expect(lattice[0]?.[0]).toEqual([1, 2]);
    expect(lattice[1]?.[0]).toEqual([2]);
    expect(lattice.flat().flat().filter((id) => id === 3 || id === 4)).toEqual([]);
  });

  it("leaves out what falls outside 08:00 to 20:00 and keeps what overlaps the edge", () => {
    const lattice = meetingLattice([section({ id: 1, day_pattern: "F", start_time: "19:30", end_time: "21:00" })]);
    expect(lattice[FIELD_ROWS - 1]?.[4]).toEqual([1]);
    expect(lattice.flat().flat()).toEqual([1]);
  });
});

describe("section facts", () => {
  const cs341 = [
    section({ id: 1, section_code: "LEC 001" }),
    section({ id: 2, section_code: "LEC 002" }),
    section({ id: 3, section_code: "TUT 101" }),
    section({ id: 4, section_code: "TST 201" }),
  ];

  it("counts the term’s sections by type in UW’s order (the header’s term fact)", () => {
    expect(typeCounts([...cs341].reverse())).toEqual([
      { count: 2, word: "lectures" },
      { count: 1, word: "tutorial" },
      { count: 1, word: "test" },
    ]);
  });

  it("counts a type it has no name for by its letters, and number-only codes as sections", () => {
    expect(typeCounts([section({ id: 1, section_code: "PRJ 001" })])).toEqual([{ count: 1, word: "PRJ" }]);
    expect(typeCounts([section({ id: 1, section_code: "1" }), section({ id: 2, section_code: "2" })])).toEqual([{ count: 2, word: "sections" }]);
    expect(typeCounts([section({ id: 1, section_code: "1" })])).toEqual([{ count: 1, word: "section" }]);
  });

  it("finds when classes run from the sections' own dates, or nothing when they have none", () => {
    const dates = classDates([
      section({ id: 1, date_start: "2027-01-11", date_end: "2027-04-12" }),
      section({ id: 2, date_start: "2027-02-22", date_end: "2027-02-22" }),
      section({ id: 3 }),
    ]);
    expect(dates).toEqual({ start: { year: 2027, month: 1, day: 11 }, end: { year: 2027, month: 4, day: 12 } });
    expect(dates === null ? null : classDatesSentence(dates)).toBe("Classes run Jan 11 to Apr 12, 2027.");
    // The widest dates come from whichever section has them, wherever it sits in UW's list.
    expect(
      classDates([
        section({ id: 4, date_start: "2027-02-22", date_end: "2027-02-22" }),
        section({ id: 5, date_start: "2027-01-13", date_end: "2027-04-09" }),
        section({ id: 6, date_start: "2027-01-11", date_end: "2027-04-05" }),
        section({ id: 7, date_start: "2027-01-18", date_end: "2027-04-12" }),
      ]),
    ).toEqual({ start: { year: 2027, month: 1, day: 11 }, end: { year: 2027, month: 4, day: 12 } });
    expect(classDates([section({ id: 1 })])).toBeNull();
    expect(classDatesSentence({ start: { year: 2026, month: 12, day: 28 }, end: { year: 2027, month: 1, day: 8 } })).toBe(
      "Classes run Dec 28, 2026 to Jan 8, 2027.",
    );
  });

  it("says what the term has not posted, and nothing when it has", () => {
    expect(unpostedSentence(cs341, "Winter 2027")).toBe("Rooms and instructors for Winter 2027 are not posted yet.");
    expect(unpostedSentence([section({ id: 1, professor: "Lap Chi Lau" })], "Winter 2027")).toBe("Rooms for Winter 2027 are not posted yet.");
    expect(unpostedSentence([section({ id: 1, location: "UW MC 4020" })], "Winter 2027")).toBe("Instructors for Winter 2027 are not posted yet.");
    expect(unpostedSentence([section({ id: 1, location: "UW MC 4020", professor: "Lap Chi Lau" })], "Winter 2027")).toBeNull();
    expect(unpostedSentence([section({ id: 1, location: "ONLN ONLINE", professor: "Lap Chi Lau" })], "Winter 2027")).toBeNull();
    expect(unpostedSentence([], "Winter 2027")).toBeNull();
  });

  it("reports a detail missing only when no section has it: UW posts some sections' rooms and instructors first", () => {
    const someInstructors = [section({ id: 1, location: "UW MC 4020", professor: "Lap Chi Lau" }), section({ id: 2, location: "UW MC 4021" })];
    expect(unpostedSentence(someInstructors, "Winter 2027")).toBeNull();
    const someRooms = [section({ id: 1, location: "UW MC 4020", professor: "Lap Chi Lau" }), section({ id: 2, location: "UW U", professor: "Trevor Brown" })];
    expect(unpostedSentence(someRooms, "Winter 2027")).toBeNull();
    // An online section has no room to post, so it does not count as one posted.
    const onlineAndUnposted = [section({ id: 1, location: "ONLN ONLINE", professor: "Lap Chi Lau" }), section({ id: 2, location: "UW U", professor: "Trevor Brown" })];
    expect(unpostedSentence(onlineAndUnposted, "Winter 2027")).toBe("Rooms for Winter 2027 are not posted yet.");
  });
});

describe("placementOf (DESIGN-SPEC m.4)", () => {
  const planHolding = (sections: Section[]): Schedule => ({
    id: 418,
    name: "Backup (mostly online)",
    termCode: "1271",
    entries: sections.map((planned, index) => ({ rowId: index + 1, courseTitle: null, credits: null, section: planned })),
    totalCredits: 0,
    conflicts: [],
    warnings: [],
    commutes: [],
  });
  const plan = toActivePlan(
    planHolding([
      section({ id: 5607, course_id: "CS 341", section_code: "TUT 101" }),
      section({ id: 8503, course_id: "CS 479", section_code: "LEC 003" }),
      section({ id: 5845, course_id: "CS 341", section_code: "LEC 002" }),
    ]),
  );

  it("finds the course’s sections in the plan, in UW’s order, with the course’s colour there", () => {
    const placement = placementOf(plan, "CS 341");
    expect(placement?.scheduleName).toBe("Backup (mostly online)");
    expect(placement?.slot).toBe(1);
    expect(placement?.sections.map((planned) => planned.classNumber)).toEqual([5845, 5607]);
    expect(placementOf(plan, "CS 479")?.slot).toBe(2);
  });

  it("has none for a course the plan does not hold, though it holds others, and none without a plan", () => {
    expect(placementOf(plan, "ECON 424")).toBeNull();
    expect(placementOf(plan, "CS 135")).toBeNull();
    expect(placementOf(null, "CS 341")).toBeNull();
  });
});

describe("professors (CD-19, CD-20)", () => {
  const professor = (id: number, name: string, extra: Partial<Parameters<typeof normalizeCourseProfessor>[0]> = {}) =>
    normalizeCourseProfessor({
      id,
      name,
      rating_liked: 4.4,
      rating_clear: 4.1,
      rating_engaging: 4.4,
      uwflow_count: 41,
      rmp_rating: null,
      rmp_difficulty: null,
      rmp_would_take_again: null,
      ...extra,
    });

  it("lists people only, and counts the placeholder 'Unknown' row’s ratings instead", () => {
    const teachers = courseTeachers([professor(10461, "Armin Jamshidpey"), professor(11983, "Unknown", { uwflow_count: 111 }), professor(7243, "Trevor Brown")]);
    expect(teachers.named.map((named) => named.name)).toEqual(["Armin Jamshidpey", "Trevor Brown"]);
    expect(teachers.unnamedRatings).toBe(111);
  });

  it("prints the RateMyProfessors figures it has, and no take-again share for the API’s -1", () => {
    expect(rmpParts(professor(1, "A", { rmp_rating: 4.4, rmp_difficulty: 4, rmp_would_take_again: 85.7 }).rmp)).toEqual([
      { key: "rating", before: "", figure: "4.4", after: "/5" },
      { key: "difficulty", before: "difficulty ", figure: "4.0", after: "/5" },
      { key: "takeAgain", before: "", figure: "86%", after: " would take again" },
    ]);
    expect(rmpParts(professor(1, "A", { rmp_rating: 3.2, rmp_would_take_again: -1 }).rmp)).toEqual([{ key: "rating", before: "", figure: "3.2", after: "/5" }]);
    expect(rmpParts(professor(1, "A", { rmp_difficulty: 2, rmp_would_take_again: 50 }).rmp)).toEqual([]);
  });
});

describe("words", () => {
  it("writes small counts as words and larger ones as figures", () => {
    expect([countWord(1), countWord(8), countWord(10), countWord(11)]).toEqual(["one", "eight", "ten", "11"]);
  });
});

describe("loadFailureSentence", () => {
  it("says what failed and when in the page’s own words, never the server’s (CD-04)", () => {
    const at = new Date(2026, 10, 25, 15, 24);
    expect(loadFailureSentence("timeout", at)).toBe("The request timed out at 15:24. Your schedules and watchlist are not affected.");
    expect(loadFailureSentence("network", at)).toBe("The server couldn’t be reached at 15:24. Your schedules and watchlist are not affected.");
    expect(loadFailureSentence("server", at)).toBe("The server had a problem at 15:24. Your schedules and watchlist are not affected.");
    expect(loadFailureSentence("forbidden", at)).toBe("The request failed at 15:24. Your schedules and watchlist are not affected.");
  });
});
