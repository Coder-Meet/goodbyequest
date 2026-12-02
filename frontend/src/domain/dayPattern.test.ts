import { describe, expect, it } from "vitest";
import scheduleFixtures from "@/demo/fixtures/schedule.fixtures.json";
import { formatDayPattern, parseDayPattern, type Weekday } from "./dayPattern";

const isWeekday = (day: number): day is Weekday => Number.isInteger(day) && day >= 0 && day <= 6;

/** The fixture's table: day pattern (sometimes followed by a note in brackets) to Sun=0 indexes. */
const EXPECTED = Object.entries(scheduleFixtures["day_pattern values the parser must handle"]).flatMap(
  ([label, days]): [string | null, number[]][] => {
    // Every entry but the "_note" maps a pattern to its days.
    if (!Array.isArray(days)) return [];
    const pattern = label.replace(/\s*\(.*\)$/, "");
    return [[pattern === "null" ? null : pattern, days]];
  },
);

describe("parseDayPattern (SC-22, BUG-19)", () => {
  it("covers every pattern in the fixture, including R, S, U and TBA", () => {
    expect(EXPECTED.map(([pattern]) => pattern)).toEqual(
      expect.arrayContaining(["MWF", "TTh", "TR", "R", "MTWRF", "S", "Sa", "Su", "U", "TBA", "", null]),
    );
  });

  it.each(EXPECTED)("parses %j as %j", (pattern, days) => {
    expect(parseDayPattern(pattern)).toEqual(days);
  });

  it.each([
    ["Th", [4]],
    ["TH", [4]],
    ["M W F", [1, 3, 5]],
    ["M,W", [1, 3]],
    ["MM", [1]],
    ["FM", [1, 5]],
    ["MTWThFSaSu", [0, 1, 2, 3, 4, 5, 6]],
  ])("parses %j as %j", (pattern, days) => {
    expect(parseDayPattern(pattern)).toEqual(days);
  });

  it.each(["TBA", "tba", "MX", "Monday", "M?", "X"])("gives no days for %j rather than a guess", (pattern) => {
    expect(parseDayPattern(pattern)).toEqual([]);
  });

  it("gives no days for undefined", () => {
    expect(parseDayPattern(undefined)).toEqual([]);
  });
});

describe("formatDayPattern", () => {
  it.each([
    [[1, 3, 5], "MWF"],
    [[2, 4], "TTh"],
    [[0, 6], "SSu"],
    [[], null],
  ] as const)("writes %j as %j, the backend’s spelling", (days, pattern) => {
    expect(formatDayPattern(days)).toBe(pattern);
  });

  it("round-trips through the parser", () => {
    for (const [, days] of EXPECTED) {
      const weekdays = days.filter(isWeekday);
      expect(weekdays).toEqual(days);
      expect(parseDayPattern(formatDayPattern(weekdays))).toEqual(days);
    }
  });
});
