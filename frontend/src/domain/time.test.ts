import { describe, expect, it } from "vitest";
import { parseTime, timeToMinutes } from "./time";

describe("parseTime", () => {
  it.each([
    ["10:30", "10:30"],
    ["10:30:00", "10:30"],
    ["08:30:59.123456", "08:30"],
    ["9:05", "09:05"],
    [" 19:00 ", "19:00"],
    ["23:59", "23:59"],
    ["00:00", "00:00"],
  ])("reads %j as %j", (value, expected) => {
    expect(parseTime(value)).toBe(expected);
  });

  it.each([null, undefined, "", "TBA", "24:00", "12:60", "1230", "10:3", "noon"])("gives null for %j", (value) => {
    expect(parseTime(value)).toBeNull();
  });
});

describe("timeToMinutes", () => {
  it("counts minutes since midnight", () => {
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("10:30")).toBe(630);
    expect(timeToMinutes("16:20")).toBe(980);
  });

  it("refuses something that is not a time", () => {
    expect(() => timeToMinutes("TBA")).toThrow(RangeError);
  });
});
