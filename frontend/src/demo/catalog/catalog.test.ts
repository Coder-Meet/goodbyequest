import { describe, expect, it } from "vitest";
import { rawCourse, rawProfessorDetail, rawSection } from "../contract";
import { capturedCourses, cs135, liveCs135, liveOfferings } from "./fixtures";
import { getCatalog } from "./index";
import { POSTED_COURSES } from "./posted";

const WEEKDAYS = ["Su", "M", "T", "W", "Th", "F", "S"] as const;
const weekdayOf = (date: string) => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

describe("the sparse catalogue", () => {
  const catalog = getCatalog("sparse");

  it("is production's term 1271 exactly as captured", () => {
    expect(catalog.terms.filter((term) => term.isActive).map((term) => term.code)).toEqual(["1271"]);
    for (const captured of capturedCourses) {
      expect(catalog.offerings.get("1271")?.get(captured.base.course_id)).toEqual({ sections: captured.sections.sections, seats: captured.seats.sections });
    }
  });

  it("keeps CS 135 out of 1271, as the morning capture had it, and in the inactive Winter 2026 only", () => {
    expect(catalog.offerings.get("1271")?.has("CS 135")).toBe(false);
    expect(catalog.offerings.get("1261")?.get("CS 135")?.sections).toEqual(cs135.sections.sections);
    expect(catalog.terms.find((term) => term.code === "1261")?.isActive).toBe(false);
  });
});

describe("the live catalogue", () => {
  const catalog = getCatalog("live");
  const winter = catalog.offerings.get("1271");

  it("adds a second open term", () => {
    expect(catalog.terms.filter((term) => term.isActive)).toEqual([
      { code: "1271", label: "Winter 2027", isDefault: true, isActive: true },
      { code: "1275", label: "Spring 2027", isDefault: false, isActive: true },
    ]);
  });

  it("is production's term 1271 after the repair, for all six captured courses", () => {
    for (const captured of capturedCourses) {
      expect(winter?.get(captured.base.course_id)).toEqual(liveOfferings.get(captured.base.course_id));
    }
    const sections = [...(winter?.values() ?? [])].flatMap((offering) => offering.sections);
    for (const section of sections) {
      expect(section.section_code).toMatch(/^(LEC|SEM|LAB|TUT|TST) \d{3}$/);
      expect(section.component).toBe(section.section_code?.split(" ")[0]);
      expect(section.date_start).not.toBeNull();
      expect(["UW U", "ONLN ONLINE"]).toContain(section.location);
    }
  });

  it("offers CS 135's four Winter 2027 sections from the evening capture, with seats from the same answer", () => {
    const offering = winter?.get("CS 135");
    expect(offering).toBe(liveCs135);
    expect(offering?.sections.map((section) => [section.id, section.section_code])).toEqual([
      [5757, "LEC 001"],
      [5760, "TST 201"],
      [5758, "TUT 101"],
      [5759, "TUT 102"],
    ]);
    expect(offering?.seats.find((seat) => seat.class_number === 5757)).toMatchObject({ enrolled: 29, capacity: 113 });
    expect(offering?.seats).toHaveLength(4);
  });

  it("puts every one-day test on a day its pattern meets", () => {
    const sections = [...catalog.offerings.values()].flatMap((term) => [...term.values()].flatMap((offering) => offering.sections));
    const tests = sections.filter((section) => section.date_start !== null && section.date_start === section.date_end);
    expect(tests.length).toBeGreaterThan(0);
    for (const test of tests) expect(test.day_pattern).toContain(weekdayOf(test.date_start ?? ""));
  });

  it("only holds sections and courses the contract allows", () => {
    for (const term of catalog.offerings.values()) {
      for (const offering of term.values()) for (const section of offering.sections) rawSection.parse(section);
    }
    for (const course of catalog.courses.values()) rawCourse.parse({ ...course, sections: [] });
  });
});

describe("the posted catalogue", () => {
  const live = getCatalog("live").offerings.get("1271");
  const winter = getCatalog("posted").offerings.get("1271");

  it("posts a room and an instructor for every section of CS 341, CS 479, ECON 101 and MATH 135, and changes nothing else", () => {
    for (const captured of capturedCourses) {
      const id = captured.base.course_id;
      const sections = winter?.get(id)?.sections ?? [];
      const before = live?.get(id)?.sections ?? [];
      if (!POSTED_COURSES.has(id)) {
        expect(sections).toEqual(before);
        continue;
      }
      // Everything but the room and the instructor is as captured.
      const unposted = (section: (typeof sections)[number]) => ({ ...section, professor: null, location: null, building: null, building_name: null });
      expect(sections.map(unposted)).toEqual(before.map(unposted));
      for (const section of sections) {
        expect(section.professor).not.toBeNull();
        expect(section.location).not.toBe("UW U");
      }
    }
  });

  it("sets the building only when the room starts with one", () => {
    const math = winter?.get("MATH 135")?.sections ?? [];
    expect(math.find((section) => section.id === 5646)).toMatchObject({ location: "MC 4020", building: "MC", building_name: "Mathematics & Computer Building" });
    expect(math.find((section) => section.id === 6096)).toMatchObject({ location: "ONLN ONLINE", building: null, building_name: null });
  });
});

describe("professor pages", () => {
  const catalog = getCatalog("live");

  it("exist for every professor a course page links to", () => {
    const linked = [...catalog.extras.values()].flatMap((extras) => extras.professors.map((professor) => professor.id));
    const listed = [...catalog.courseProfessors.values()].flatMap((list) => list.map((professor) => professor.id));
    for (const id of [...linked, ...listed]) expect(catalog.professors.has(id)).toBe(true);
  });

  it("keep the four captured pages as they are", () => {
    expect(catalog.professors.get(7243)?.reviews).toHaveLength(5);
    expect(catalog.professors.get(11983)?.name).toBe("Unknown");
  });

  it("build the others from the course lists and reviews, -1 sentinel included", () => {
    const ayub = rawProfessorDetail.parse(catalog.professors.get(10232));
    expect(ayub).toMatchObject({ name: "Ali Ayub", rmp_would_take_again: -1, picture_url: null, courses: [{ course_id: "CS 479", title: "Neural Networks" }] });
    expect(ayub.reviews.every((review) => review.course_id === "CS 479")).toBe(true);
  });
});
