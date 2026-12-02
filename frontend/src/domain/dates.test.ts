import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import cs341Detail from "@/demo/fixtures/public/course-cs-341-detail.json";
import professorUnknown from "@/demo/fixtures/public/professor-11983-unknown.json";
import { addDays, compareLocalDates, localDateOf, localDateToDate, parseLocalDate, parseServerDateTime } from "./dates";

describe("parseLocalDate", () => {
  it("reads a date with no time zone shift (the old export lost the last class this way)", () => {
    expect(parseLocalDate("2026-04-06")).toEqual({ year: 2026, month: 4, day: 6 });
    expect(localDateToDate({ year: 2026, month: 4, day: 6 }).getDate()).toBe(6);
  });

  it.each([null, undefined, "", "2026-02-30", "2026-13-01", "06/04/2026", "2026-4-6"])("gives null for %j", (value) => {
    expect(parseLocalDate(value)).toBeNull();
  });
});

describe("local date arithmetic", () => {
  it("adds days across months and years", () => {
    expect(addDays({ year: 2026, month: 1, day: 5 }, 91)).toEqual({ year: 2026, month: 4, day: 6 });
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({ year: 2027, month: 1, day: 1 });
    expect(addDays({ year: 2026, month: 3, day: 1 }, -1)).toEqual({ year: 2026, month: 2, day: 28 });
  });

  it("orders dates", () => {
    const a = { year: 2026, month: 3, day: 2 };
    expect(compareLocalDates(a, { year: 2026, month: 3, day: 3 })).toBeLessThan(0);
    expect(compareLocalDates(a, { ...a })).toBe(0);
    expect(compareLocalDates({ year: 2027, month: 1, day: 1 }, a)).toBeGreaterThan(0);
  });

  it("finds the calendar date of a moment in local time", () => {
    expect(localDateOf(new Date(2026, 10, 19, 23, 59))).toEqual({ year: 2026, month: 11, day: 19 });
  });
});

describe("parseServerDateTime (PR-10)", () => {
  // Reading a value without an offset as local time is only wrong away from UTC, and CI runs in
  // UTC; so these tests run in Toronto's zone on every machine. Node applies a TZ change at once
  // in a child process (Vitest's default pool), not in a worker thread: the first test says so.
  beforeAll(() => {
    vi.stubEnv("TZ", "America/Toronto");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("runs in a zone that is not UTC", () => {
    expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(300);
  });

  it.each([
    ["2026-11-19T14:45:28.575567+00:00", Date.UTC(2026, 10, 19, 14, 45, 28, 575)],
    ["2026-03-09 18:22:10.166073", Date.UTC(2026, 2, 9, 18, 22, 10, 166)],
    ["2025-04-03 01:47:02.608142+00:00", Date.UTC(2025, 3, 3, 1, 47, 2, 608)],
    ["2026-03-09 18:22:10-05:00", Date.UTC(2026, 2, 9, 23, 22, 10)],
    ["2026-03-09T18:22Z", Date.UTC(2026, 2, 9, 18, 22)],
    ["2026-03-09 18:22:10+0530", Date.UTC(2026, 2, 9, 12, 52, 10)],
  ])("reads %j, with a space or a T, as UTC when there is no offset", (value, expected) => {
    expect(parseServerDateTime(value)?.getTime()).toBe(expected);
  });

  it.each([null, undefined, "", "yesterday", "2026-02-30 10:00:00", "2026-03-09 25:00:00", "2026-03-09"])(
    "gives null for %j",
    (value) => {
      expect(parseServerDateTime(value)).toBeNull();
    },
  );

  it("reads every review date in the captured fixtures", () => {
    const dates = [...cs341Detail.reviews, ...professorUnknown.reviews].map((review) => review.created_at);
    expect(dates.length).toBeGreaterThan(50);
    for (const date of dates) expect(parseServerDateTime(date)).toBeInstanceOf(Date);
  });
});
