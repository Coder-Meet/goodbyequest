import { describe, expect, it } from "vitest";
import { commute, section } from "../testing/sections";
import { backToBackWalks, walkLevel } from "./walks";

// Plan A in Winter 2027, as captured: rooms read "UW U", so no walk time is known.
const planA = [
  section(5646, { course_id: "MATH 135", section_code: "LEC 001", day_pattern: "MWF", start_time: "13:30", end_time: "14:20" }),
  section(3105, { course_id: "ECON 101", section_code: "LEC 002", day_pattern: "MW", start_time: "14:30", end_time: "15:50" }),
  section(8503, { course_id: "CS 479", section_code: "LEC 003", day_pattern: "MW", start_time: "16:00", end_time: "17:20" }),
  section(6247, { course_id: "MATH 135", section_code: "TUT 101", day_pattern: "M", start_time: "16:00", end_time: "17:20" }),
  section(5607, { course_id: "CS 341", section_code: "LEC 001", day_pattern: "TTh", start_time: "10:00", end_time: "11:20" }),
  section(4904, { course_id: "BET 210", section_code: "LEC 081", day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" }),
];

describe("backToBackWalks (SC-44)", () => {
  it("lists classes at most 30 minutes apart, one row per pair with its days, and '?' when rooms are not posted", () => {
    const walks = backToBackWalks(planA, []);
    expect(walks.map((walk) => [walk.from.classNumber, walk.to.classNumber, walk.days, walk.gapMinutes, walk.minutes, walk.level])).toEqual([
      [5646, 3105, [1, 3], 10, null, "unknown"],
      [3105, 8503, [1, 3], 10, null, "unknown"],
      [3105, 6247, [1], 10, null, "unknown"],
    ]);
  });

  it("takes the walk from the server’s times and flags one longer than the gap", () => {
    const walks = backToBackWalks(planA, [
      commute({ fromCourse: "MATH 135", toCourse: "ECON 101", day: 1, minutes: 4.2, gapMinutes: 10, exceedsGap: false }),
      commute({ fromCourse: "ECON 101", toCourse: "CS 479", day: 1, minutes: 15.5, gapMinutes: 10, exceedsGap: true }),
    ]);
    expect(walks[0]).toMatchObject({ minutes: 4.2, level: "comfortable", tooLong: false });
    expect(walks[1]).toMatchObject({ minutes: 15.5, level: "long", tooLong: true });
  });

  it("knows a walk inside one building takes no time", () => {
    const a = section(1, { course_id: "CS 341", day_pattern: "T", start_time: "10:00", end_time: "11:20", location: "UW MC 4020", building: "MC" });
    const b = section(2, { course_id: "CS 350", day_pattern: "T", start_time: "11:30", end_time: "12:20", location: "UW MC 2065", building: "MC" });
    expect(backToBackWalks([a, b], [])[0]).toMatchObject({ minutes: 0, sameBuilding: "MC", level: "comfortable", tooLong: false });
  });

  it("reads the building from the room when the schedule sends none, as the server reads it, so a walk to the next floor is never '?' (owner report 2026-12-01)", () => {
    // A schedule's sections carry no `building`, and the server times no walk inside one building.
    const cs479 = section(1, { course_id: "CS 479", day_pattern: "MW", start_time: "10:00", end_time: "11:20", location: "MC 4061" });
    const cs454 = section(2, { course_id: "CS 454", day_pattern: "MW", start_time: "11:30", end_time: "12:50", location: "MC 2038" });
    expect(backToBackWalks([cs479, cs454], [])).toMatchObject([{ days: [1, 3], gapMinutes: 10, minutes: 0, sameBuilding: "MC", level: "comfortable", tooLong: false }]);
    // "E7 5343" is in E7, a building with a digit.
    const e7 = section(3, { course_id: "ECE 457C", day_pattern: "F", start_time: "09:30", end_time: "10:20", location: "UW E7 5343" });
    const e7Again = section(4, { course_id: "ECE 380", day_pattern: "F", start_time: "10:30", end_time: "11:20", location: "E7 4053" });
    expect(backToBackWalks([e7, e7Again], [])[0]).toMatchObject({ sameBuilding: "E7", minutes: 0 });
  });

  it("keeps a walk between two buildings the server's, and unknown without its time or a posted room", () => {
    const mc = section(1, { course_id: "CS 484", day_pattern: "T", start_time: "10:00", end_time: "11:20", location: "MC 2035" });
    const phy = section(2, { course_id: "MTHEL 298", day_pattern: "T", start_time: "11:30", end_time: "12:50", location: "PHY 145" });
    const unposted = section(3, { course_id: "ECON 101", day_pattern: "T", start_time: "13:00", end_time: "14:20" });
    const timed = commute({ fromCourse: "CS 484", toCourse: "MTHEL 298", day: 2, minutes: 24.5, gapMinutes: 10, exceedsGap: true });
    expect(backToBackWalks([mc, phy, unposted], [timed]).map((walk) => [walk.minutes, walk.sameBuilding, walk.level, walk.tooLong])).toEqual([
      [24.5, null, "long", true],
      [null, null, "unknown", false],
    ]);
  });

  it("ignores classes more than 30 minutes apart, online sections, and pairs that never share a date", () => {
    const morning = section(1, { course_id: "A 100", day_pattern: "F", start_time: "09:00", end_time: "09:50" });
    const later = section(2, { course_id: "B 100", day_pattern: "F", start_time: "10:30", end_time: "11:20" });
    const test = section(3, { course_id: "C 100", section_code: "TST 201", day_pattern: "F", start_time: "09:55", end_time: "10:25", date_start: "2027-03-05", date_end: "2027-03-05" });
    const lecture = section(4, { course_id: "D 100", day_pattern: "F", start_time: "08:00", end_time: "09:50", date_start: "2027-01-11", date_end: "2027-02-26" });
    expect(backToBackWalks([morning, later], [])).toEqual([]);
    expect(backToBackWalks([lecture, test], [])).toEqual([]);
  });

  it("counts a gap of exactly 30 minutes as back to back, and 31 minutes as not", () => {
    const first = section(1, { course_id: "A 100", day_pattern: "W", start_time: "09:00", end_time: "09:50" });
    const after30 = section(2, { course_id: "B 100", day_pattern: "W", start_time: "10:20", end_time: "11:10" });
    const after31 = section(3, { course_id: "C 100", day_pattern: "W", start_time: "10:21", end_time: "11:10" });
    expect(backToBackWalks([first, after30], []).map((walk) => [walk.from.classNumber, walk.to.classNumber, walk.gapMinutes])).toEqual([[1, 2, 30]]);
    expect(backToBackWalks([first, after31], [])).toEqual([]);
  });

  it("does not time a walk out of a class the student is still in", () => {
    const a = section(1, { course_id: "A 100", day_pattern: "M", start_time: "10:00", end_time: "10:50" });
    const overlapping = section(2, { course_id: "B 100", day_pattern: "M", start_time: "10:30", end_time: "11:30" });
    const c = section(3, { course_id: "C 100", day_pattern: "M", start_time: "11:00", end_time: "11:50" });
    expect(backToBackWalks([a, overlapping, c], []).map((walk) => [walk.from.classNumber, walk.to.classNumber])).toEqual([]);
  });
});

describe("walkLevel (SC-44)", () => {
  it("calls 9 minutes or less comfortable, 14 or less tight, longer long, and no time unknown", () => {
    expect([walkLevel(0), walkLevel(9), walkLevel(9.1), walkLevel(14), walkLevel(14.5), walkLevel(null)]).toEqual([
      "comfortable",
      "comfortable",
      "tight",
      "tight",
      "long",
      "unknown",
    ]);
  });
});
