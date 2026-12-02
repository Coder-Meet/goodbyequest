import { describe, expect, it } from "vitest";
import { buildScheduleSection, buildSection } from "@/test/factories";
import { extractBuilding, walkingMinutes } from "./catalog/campus";
import { DemoDb } from "./db";
import { scenarioProfile } from "./scenarios";
import { computeCommutes, detectConflicts, detectWarnings, snapshotSection, totalCredits } from "./schedules";

const at = (overrides: Parameters<typeof buildScheduleSection>[0]) => buildScheduleSection(overrides);

describe("totalCredits (`_total_credits`)", () => {
  it("counts each course once, says null when any course's credits are unknown, and 0 for an empty schedule", () => {
    const lecture = at({ course_id: "CS 341", section_id: 5607, course_credits: 0.5 });
    const tutorial = at({ course_id: "CS 341", section_id: 5997, section_code: "TUT 101", course_credits: 0.5 });
    const math = at({ course_id: "MATH 135", section_id: 3105, course_credits: 0.5 });
    expect(totalCredits([lecture, tutorial, math])).toBe(1);
    expect(totalCredits([lecture, at({ course_id: "ECON 101", course_credits: null })])).toBeNull();
    expect(totalCredits([])).toBe(0);
  });
});

describe("detectConflicts (the backend's rule, quirks included)", () => {
  it("labels each side by the first word of its section code", () => {
    const lecture = at({ course_id: "CS 479", section_code: "LEC 3", day_pattern: "MW", start_time: "16:00:00", end_time: "17:20:00" });
    const tutorial = at({ course_id: "MATH 135", section_code: "TUT 101", day_pattern: "M", start_time: "16:00", end_time: "17:20" });
    expect(detectConflicts([lecture, tutorial])).toEqual(["CS 479 (LEC) conflicts with MATH 135 (TUT) on M"]);
  });

  it('writes a Tuesday-Thursday clash as "T,h", and calls Tuesday and Thursday a clash (D2)', () => {
    const tth = at({ course_id: "CS 341", section_code: "1", day_pattern: "TTh" });
    expect(detectConflicts([tth, at({ course_id: "CS 350", section_code: "1", day_pattern: "TTh" })])).toEqual([
      "CS 341 (1) conflicts with CS 350 (1) on T,h",
    ]);
    expect(detectConflicts([at({ day_pattern: "T" }), at({ course_id: "STAT 230", day_pattern: "Th" })])).toEqual([
      "CS 341 (1) conflicts with STAT 230 (1) on T",
    ]);
  });

  it("never reports a section without days, or one whose times are missing", () => {
    const online = at({ day_pattern: null, start_time: null, end_time: null });
    const timeless = at({ course_id: "ECON 101", day_pattern: "TTh", start_time: null, end_time: null });
    expect(detectConflicts([at({}), online, timeless])).toEqual([]);
  });

  it("does not count back-to-back classes as overlapping", () => {
    expect(detectConflicts([at({ end_time: "11:20" }), at({ course_id: "CS 350", start_time: "11:20", end_time: "12:20" })])).toEqual([]);
  });
});

describe("computeCommutes", () => {
  const mondayAt = (course: string, start: string, end: string, location: string) =>
    at({ course_id: course, day_pattern: "M", start_time: start, end_time: end, location });

  it("warns when the walk is longer than the gap, using the backend's walking times", () => {
    expect(computeCommutes([mondayAt("MATH 135", "13:30:00", "14:20:00", "MC 4020"), mondayAt("CS 479", "14:30", "15:50", "RCH 101")])).toEqual([
      {
        from_course: "MATH 135",
        to_course: "CS 479",
        from_bldg: "MC",
        from_bldg_name: "Mathematics & Computer Building",
        to_bldg: "RCH",
        to_bldg_name: "J.R. Coutts Engineering Lecture Hall",
        minutes: 11.1,
        gap_minutes: 10,
        day: "Mon",
        warning: true,
      },
    ]);
  });

  it("skips gaps over 30 minutes, the same building, and rooms with no building", () => {
    expect(computeCommutes([mondayAt("A 1", "09:00", "09:50", "MC 1"), mondayAt("B 1", "10:30", "11:20", "RCH 101")])).toEqual([]);
    expect(computeCommutes([mondayAt("A 1", "09:00", "09:50", "MC 1"), mondayAt("B 1", "10:00", "10:50", "MC 2")])).toEqual([]);
    expect(computeCommutes([mondayAt("A 1", "09:00", "09:50", "UW U"), mondayAt("B 1", "10:00", "10:50", "MC 2")])).toEqual([]);
  });

  it('ignores "R", which the backend does not read as Thursday', () => {
    const thursday = (course: string, start: string, end: string, location: string) =>
      at({ course_id: course, day_pattern: "R", start_time: start, end_time: end, location });
    expect(computeCommutes([thursday("A 1", "09:00", "09:50", "MC 1"), thursday("B 1", "10:00", "10:50", "RCH 1")])).toEqual([]);
  });

  it('treats "TBA" as a building it has no walking time for', () => {
    const [commute] = computeCommutes([mondayAt("A 1", "09:00", "09:50", "TBA"), mondayAt("B 1", "10:00", "10:50", "MC 2")]);
    expect(commute).toMatchObject({ from_bldg: "TBA", from_bldg_name: "TBA", minutes: null, warning: false });
  });
});

describe("campus helpers", () => {
  it.each([
    ["MC 4058", "MC"],
    ["e7 5343", "E7"],
    ["UW U", null],
    ["ONLN ONLINE", null],
    ["TBA", "TBA"],
    [null, null],
  ])("extractBuilding(%j) is %j", (room, building) => {
    expect(extractBuilding(room)).toBe(building);
  });

  it("reads walking times in either direction and knows nothing about other buildings", () => {
    expect(walkingMinutes("RCH", "MC")).toBe(11.1);
    expect(walkingMinutes("MC", "MC")).toBe(0);
    expect(walkingMinutes("MC", "PAC")).toBeNull();
  });
});

describe("detectWarnings", () => {
  const db = new DemoDb(scenarioProfile("default"), { now: () => new Date("2026-11-19T15:00:00Z") });

  it("asks for each component the term offers and the schedule lacks", () => {
    const lecture = at({ course_id: "CS 341", section_code: "LEC 1" });
    expect(detectWarnings(db, [lecture], "1271")).toEqual([
      "CS 341: Missing required TUT section. Please add it to your schedule.",
      "CS 341: Missing required TST section. Please add it to your schedule.",
    ]);
  });

  it("never fires for numeric section codes (D4)", () => {
    // The morning capture's codes are numbers, so the backend can tell no component from another.
    const sparse = new DemoDb(scenarioProfile("sparse"), { now: () => new Date("2026-11-19T15:00:00Z") });
    expect(detectWarnings(sparse, [at({ course_id: "ECON 101", section_code: "1" })], "1271")).toEqual([]);
  });
});

describe("snapshotSection", () => {
  it("stores the add endpoint's HH:MM:SS times and apply-changes' HH:MM times (B6)", () => {
    const section = buildSection();
    expect(snapshotSection(1, section, "addCourse")).toMatchObject({ startTime: "10:00:00", endTime: "11:20:00" });
    expect(snapshotSection(1, section, "applyChanges")).toMatchObject({ startTime: "10:00", endTime: "11:20" });
    expect(snapshotSection(1, buildSection({ start_time: null, end_time: null }), "addCourse")).toMatchObject({ startTime: null, endTime: null });
  });
});
