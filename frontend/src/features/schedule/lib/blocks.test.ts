import { describe, expect, it } from "vitest";
import scheduleFixtures from "@/demo/fixtures/schedule.fixtures.json";
import { parseDayPattern } from "@/domain/dayPattern";
import { day, fixtureSection, section } from "../testing/sections";
import { classDays, meetingsOf, meetingsOnDate, meetsOn, shareADateOn, shelfSections } from "./blocks";

describe("meetingsOf (SC-19, SC-22)", () => {
  it("draws a section once per meeting day, at its start time, as long as it lasts", () => {
    expect(meetingsOf(section(1, { day_pattern: "MWF", start_time: "10:30:00", end_time: "11:20:00" }))).toMatchObject([
      { day: 1, start: 630, end: 680 },
      { day: 3, start: 630, end: 680 },
      { day: 5, start: 630, end: 680 },
    ]);
  });

  // The fixture's table holds every spelling the data uses; each must land on the right days.
  const patterns = Object.entries(scheduleFixtures["day_pattern values the parser must handle"]).filter(
    (entry): entry is [string, number[]] => Array.isArray(entry[1]),
  );
  it.each(patterns)("puts %s on the days %j", (key, expected) => {
    const pattern = key === "null" ? null : key.split(" ")[0];
    const meetings = meetingsOf(section(1, { day_pattern: pattern ?? null }));
    expect(meetings.map((meeting) => meeting.day).sort()).toEqual([...expected].sort());
    expect(parseDayPattern(pattern)).toEqual(expected);
  });

  it("never invents a time: days without a time, and TBA, give no block (SC-25, BUG-19)", () => {
    expect(meetingsOf(section(1, { day_pattern: "MW", start_time: null, end_time: null }))).toEqual([]);
    expect(meetingsOf(section(1, { day_pattern: "TBA" }))).toEqual([]);
  });

  it("reads Thursday written R, and Saturday and Sunday as S, Sa, Su and U", () => {
    expect(meetingsOf(section(1, { day_pattern: "TR" })).map((meeting) => meeting.day)).toEqual([2, 4]);
    expect(meetingsOf(section(1, { day_pattern: "SU" })).map((meeting) => meeting.day)).toEqual([6, 0]);
  });
});

describe("meetsOn (SC-23)", () => {
  const test = fixtureSection(1003); // CS 135 TST 201, Mon 2026-03-02 only
  const lecture = fixtureSection(1001); // CS 135 LEC 001, MWF Jan 5 to Apr 6 2026

  it("shows a one-day test only on its date", () => {
    expect(meetsOn(test, day("2026-03-02"))).toBe(true);
    expect(meetsOn(test, day("2026-03-09"))).toBe(false);
    expect(meetsOn(test, day("2026-02-23"))).toBe(false);
  });

  it("keeps a section inside its first and last day, both included", () => {
    expect(meetsOn(lecture, day("2026-01-05"))).toBe(true);
    expect(meetsOn(lecture, day("2026-04-06"))).toBe(true);
    expect(meetsOn(lecture, day("2026-01-02"))).toBe(false);
    expect(meetsOn(lecture, day("2026-04-08"))).toBe(false);
    expect(meetsOn(lecture, day("2026-01-06"))).toBe(false); // a Tuesday
  });

  it("shows a section with no dates on every matching weekday", () => {
    expect(meetsOn(fixtureSection(1002), day("2031-06-03"))).toBe(true); // TUT 101, TTh, no dates
  });

  it("orders a date’s meetings by start time", () => {
    expect(meetingsOnDate([test, lecture, fixtureSection(2001)], day("2026-03-02")).map((meeting) => meeting.section.classNumber)).toEqual([
      1001, 2001, 1003,
    ]);
  });
});

describe("shareADateOn", () => {
  it("needs a date both sections meet on that falls on the day", () => {
    const test = fixtureSection(1003);
    expect(shareADateOn(test, fixtureSection(1001), 1)).toBe(true);
    expect(shareADateOn(test, fixtureSection(1001), 3)).toBe(false);
    expect(shareADateOn(test, section(9, { date_start: "2026-03-03", date_end: "2026-04-01" }), 1)).toBe(false);
    expect(shareADateOn(section(8, {}), section(9, {}), 6)).toBe(true);
  });
});

describe("shelfSections (SC-24, SC-25)", () => {
  it("puts online sections, unposted meetings and days without a time on the shelf, and nothing else", () => {
    const online = section(4904, { course_id: "BET 210", day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" });
    const daysOnly = section(3105, { course_id: "ECON 101", day_pattern: "MW", start_time: null, end_time: null });
    const tba = section(7, { course_id: "AFM 101", day_pattern: "TBA" });
    const timed = section(5607, { course_id: "CS 341" });
    expect(shelfSections([timed, daysOnly, online, tba]).map((entry) => entry.classNumber)).toEqual([7, 4904, 3105]);
  });

  it("lists the days classes meet on, Monday first", () => {
    expect(classDays([section(1, { day_pattern: "SU" }), section(2, { day_pattern: "MW" }), section(3, { day_pattern: "F", start_time: null })])).toEqual([
      1, 3, 6, 0,
    ]);
  });
});
