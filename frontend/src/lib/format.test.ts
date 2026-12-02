import { describe, expect, it } from "vitest";
import type { Weekday } from "@/domain/dayPattern";
import {
  formatClock,
  formatCount,
  formatDate,
  formatDays,
  formatTime12h,
  formatTimeRange,
  plural,
  pluralize,
  TIME_NOT_POSTED,
} from "./format";

describe("formatCount", () => {
  it("groups thousands with commas and rounds to a whole number", () => {
    expect(formatCount(10950)).toBe("10,950");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1234567)).toBe("1,234,567");
    expect(formatCount(2.6)).toBe("3");
  });
});

describe("plural", () => {
  it("uses the singular for exactly one and the plural for everything else", () => {
    expect(plural(1, "section")).toBe("1 section");
    expect(plural(0, "section")).toBe("0 sections");
    expect(plural(3, "section")).toBe("3 sections");
    expect(plural(10950, "course")).toBe("10,950 courses");
  });

  it("takes an irregular plural", () => {
    expect(plural(2, "class", "classes")).toBe("2 classes");
    expect(pluralize(1, "class", "classes")).toBe("class");
  });

  it("gives the word alone with pluralize", () => {
    expect(pluralize(4, "lecture")).toBe("lectures");
    expect(pluralize(1, "lecture")).toBe("lecture");
  });
});

describe("formatDate", () => {
  const alertDay = new Date(2026, 10, 12, 15, 22);
  const firstDay = new Date(2027, 0, 11);

  it("writes each style the copy deck uses", () => {
    expect(formatDate(alertDay)).toBe("12 Nov");
    expect(formatDate(alertDay, "dayMonthYear")).toBe("12 Nov 2026");
    expect(formatDate(firstDay, "monthDay")).toBe("Jan 11");
    expect(formatDate(firstDay, "monthDayYear")).toBe("Jan 11, 2027");
  });
});

describe("formatClock", () => {
  it("is a 24-hour time with two-digit hours", () => {
    expect(formatClock(new Date(2026, 10, 19, 15, 22))).toBe("15:22");
    expect(formatClock(new Date(2026, 10, 19, 8, 5))).toBe("08:05");
  });
});

describe("formatTimeRange", () => {
  it("joins two times with an en dash and no spaces", () => {
    expect(formatTimeRange("10:00", "11:20")).toBe("10:00–11:20");
  });

  it("prints Not posted for anything that is not a time of day, never a wrong time", () => {
    expect(formatTimeRange("TBA", "11:20")).toBe(TIME_NOT_POSTED);
    expect(formatTimeRange("10:00", "25:00")).toBe(TIME_NOT_POSTED);
    expect(formatTimeRange("10:00", "11:60")).toBe(TIME_NOT_POSTED);
    expect(TIME_NOT_POSTED).toBe("Not posted");
  });
});

describe("formatTime12h", () => {
  it.each([
    ["00:05", "12:05 AM"],
    ["09:30", "9:30 AM"],
    ["12:00", "12:00 PM"],
    ["13:30", "1:30 PM"],
    ["23:59", "11:59 PM"],
  ])("%s is %s", (time, expected) => {
    expect(formatTime12h(time)).toBe(expected);
  });

  it("prints Not posted for malformed input instead of a wrong time", () => {
    expect(formatTime12h("1:3")).toBe(TIME_NOT_POSTED);
    expect(formatTime12h("12:60")).toBe(TIME_NOT_POSTED);
    expect(formatTime12h("24:00")).toBe(TIME_NOT_POSTED);
    expect(formatTime12h("")).toBe(TIME_NOT_POSTED);
  });
});

describe("formatDays", () => {
  const tuesdayThursday: Weekday[] = [4, 2];

  it("prints days as words in week order, Monday first", () => {
    expect(formatDays(tuesdayThursday)).toBe("Tue Thu");
    expect(formatDays([5, 1, 3])).toBe("Mon Wed Fri");
    expect(formatDays([0, 6, 1])).toBe("Mon Sat Sun");
  });

  it("prints UW’s canonical tokens: Th for Thursday, S for Saturday, Su for Sunday", () => {
    expect(formatDays(tuesdayThursday, "tokens")).toBe("T Th");
    expect(formatDays([1, 3, 5], "tokens")).toBe("M W F");
    expect(formatDays([6, 0], "tokens")).toBe("S Su");
    expect(formatDays([4], "tokens")).not.toContain("R");
  });

  it("names each day once and gives nothing for no days", () => {
    expect(formatDays([2, 2, 4, 4])).toBe("Tue Thu");
    expect(formatDays([])).toBe("");
  });
});
