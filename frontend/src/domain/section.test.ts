import { describe, expect, it } from "vitest";
import oldFormat from "@/demo/fixtures/course-sections-cs135.json";
import bet210 from "@/demo/fixtures/public/course-bet-210-sections.json";
import cs341 from "@/demo/fixtures/public/course-cs-341-sections.json";
import cs479 from "@/demo/fixtures/public/course-cs-479-sections.json";
import econ101 from "@/demo/fixtures/public/course-econ-101-sections.json";
import math135 from "@/demo/fixtures/public/course-math-135-sections.json";
import { normalizeSection, type RawSectionFields, type Section, toRawLocation } from "./section";

const normalizeAll = (sections: readonly (RawSectionFields & { id: number })[]) =>
  sections.map((section) => normalizeSection(section.id, section));

function byClassNumber(sections: Section[], classNumber: number): Section {
  const section = sections.find((candidate) => candidate.classNumber === classNumber);
  if (section === undefined) throw new Error(`No section ${classNumber} in the fixture`);
  return section;
}

const ALL_CURRENT = [cs341, cs479, econ101, math135, bet210].flatMap((fixture) => normalizeAll(fixture.sections));

describe("normalizeSection: the current-term format (numeric section codes, BUG-20, CO-30)", () => {
  const econ = normalizeAll(econ101.sections);

  it("labels a numeric code 'Sec N' and invents no type", () => {
    expect(byClassNumber(econ, 7622)).toMatchObject({ code: "101", type: null, label: "Sec 101" });
    for (const section of ALL_CURRENT) {
      expect(section.type).toBeNull();
      expect(section.label).toMatch(/^Sec \d+$/);
    }
  });

  it("reads Thursday written R, alone and in TR (CO-30, BUG-19)", () => {
    expect(byClassNumber(econ, 8462).days).toEqual([4]);
    expect(byClassNumber(econ, 3593).days).toEqual([2, 4]);
  });

  it("keeps days with no posted time as 'days only', never a made-up time (BUG-19)", () => {
    expect(byClassNumber(econ, 3104)).toMatchObject({ days: [1, 3], time: null, meeting: "daysOnly" });
  });

  it("marks ONLN ONLINE sections as online and UW U as room TBA (CO-30)", () => {
    expect(byClassNumber(econ, 3515)).toMatchObject({ days: [], time: null, meeting: "online", location: { kind: "online" } });
    expect(byClassNumber(econ, 3104).location).toEqual({ kind: "tba" });
  });

  it("turns the TBA instructor into nobody, and leaves the unposted dates empty", () => {
    for (const section of ALL_CURRENT) {
      expect(section.instructor).toBeNull();
      expect(section.dates).toBeNull();
    }
  });

  it("keeps both sections that share a section code, told apart by class number (CO-37)", () => {
    const sections = normalizeAll(cs479.sections);
    const codeOne = sections.filter((section) => section.code === "1");
    expect(codeOne.map((section) => section.classNumber)).toEqual([6355, 6073]);
    expect(new Set(sections.map((section) => section.classNumber)).size).toBe(sections.length);
  });

  it("draws a timed in-person section as scheduled, with seats from the stored numbers", () => {
    expect(byClassNumber(normalizeAll(cs479.sections), 6073)).toMatchObject({
      days: [1, 3],
      time: { start: "10:00", end: "11:20" },
      meeting: "scheduled",
      seats: { enrolled: 68, capacity: 70, status: "nearlyFull", open: 2 },
    });
  });
});

describe("normalizeSection: the earlier format (LEC 1, TST 201)", () => {
  const sections = normalizeAll(oldFormat.sections);

  it("reads the type from the section code", () => {
    expect(sections.map((section) => [section.code, section.type, section.label])).toEqual([
      ["LEC 1", "LEC", "LEC 1"],
      ["TST 201", "TST", "TST 201"],
      ["TUT 101", "TUT", "TUT 101"],
      ["TUT 102", "TUT", "TUT 102"],
    ]);
  });

  it("reads Th, dates, several instructors and over-enrolment", () => {
    expect(byClassNumber(sections, 5956)).toMatchObject({
      days: [2, 4],
      time: { start: "08:30", end: "09:50" },
      dates: { start: { year: 2026, month: 1, day: 5 }, end: { year: 2026, month: 4, day: 6 } },
      seats: { enrolled: 127, capacity: 125, status: "full", open: 0 },
    });
    expect(byClassNumber(sections, 5959)).toMatchObject({
      instructor: "Deven Wolff, Karen Anderson",
      dates: { start: { year: 2026, month: 3, day: 2 }, end: { year: 2026, month: 3, day: 2 } },
    });
  });
});

describe("normalizeSection: edge cases", () => {
  const base: RawSectionFields = {
    course_id: "CS 135",
    section_code: "LEC 001",
    professor: "Jane Doe",
    day_pattern: "MWF",
    start_time: "10:30:00",
    end_time: "11:20:00",
    location: "UW MC 4020",
    seats_current: 0,
    seats_capacity: 0,
  };

  it("trims HH:MM:SS to HH:MM", () => {
    expect(normalizeSection(1, base).time).toEqual({ start: "10:30", end: "11:20" });
  });

  it.each([
    ["no start", { start_time: null }],
    ["no end", { end_time: null }],
    ["an end before the start", { start_time: "11:20", end_time: "10:30" }],
    ["a time that is not one", { start_time: "TBA" }],
  ])("has no time with %s, so nothing is drawn at a guessed hour", (_name, change) => {
    expect(normalizeSection(1, { ...base, ...change })).toMatchObject({ time: null, meeting: "daysOnly" });
  });

  it("has no meeting at all for a TBA pattern, and never puts it on Tuesday (SC-25)", () => {
    expect(normalizeSection(1, { ...base, day_pattern: "TBA" })).toMatchObject({ days: [], meeting: "unscheduled" });
  });

  it.each([
    ["SEM 001", "SEM"],
    ["LAB 101", "LAB"],
    ["lec 002", "LEC"],
    ["OLN 081", "OTHER"],
  ] as const)("types %j as %s", (code, type) => {
    expect(normalizeSection(1, { ...base, section_code: code })).toMatchObject({ type, label: code });
  });

  it("labels a section with no code by its class number", () => {
    expect(normalizeSection(5607, { ...base, section_code: null })).toMatchObject({ code: null, type: null, label: "Class 5607" });
  });

  it("drops dates that are missing, malformed or in the wrong order", () => {
    expect(normalizeSection(1, { ...base, date_start: "2026-01-05", date_end: null }).dates).toBeNull();
    expect(normalizeSection(1, { ...base, date_start: "2026-04-06", date_end: "2026-01-05" }).dates).toBeNull();
    expect(normalizeSection(1, { ...base, date_start: "Jan 5", date_end: "2026-04-06" }).dates).toBeNull();
  });

  it("keeps the building the backend matched", () => {
    expect(normalizeSection(1, { ...base, building: "MC", building_name: "Mathematics & Computer Building" }).location).toEqual({
      kind: "room",
      text: "MC 4020",
      building: "MC",
      buildingName: "Mathematics & Computer Building",
    });
  });
});

describe("toRawLocation", () => {
  it("spells a location the way the backend stores it, and sends nothing for an unposted room", () => {
    expect(toRawLocation({ kind: "room", text: "MC 4020", building: "MC" })).toBe("MC 4020");
    expect(toRawLocation({ kind: "online" })).toBe("ONLN ONLINE");
    expect(toRawLocation({ kind: "tba" })).toBeNull();
  });
});
