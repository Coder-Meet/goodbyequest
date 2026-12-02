import { describe, expect, it } from "vitest";
import { day, section } from "../testing/sections";
import { classSpan, openingDate, teachingWeek } from "./term";

const winter2027 = [
  section(5607, { date_start: "2027-01-11", date_end: "2027-04-12" }),
  section(8503, { date_start: "2027-01-12", date_end: "2027-04-09" }),
  section(4904, { day_pattern: null, start_time: null, end_time: null }),
];

describe("classSpan (SC-57)", () => {
  it("takes the class dates from the sections that have them", () => {
    expect(classSpan(winter2027, "1271")).toEqual({ start: day("2027-01-11"), end: day("2027-04-12"), posted: true });
  });

  it("falls back to the term code’s nominal dates, marked as not posted, when no section has dates", () => {
    const span = classSpan([section(1, {})], "1271");
    expect(span).toMatchObject({ start: day("2027-01-04"), posted: false });
  });

  it("has nothing to go on without dates or a readable term", () => {
    expect(classSpan([], null)).toBeNull();
    expect(classSpan([], "nonsense")).toBeNull();
  });
});

describe("openingDate (SC-49)", () => {
  const span = classSpan(winter2027, "1271");

  it("opens on today while classes run", () => {
    expect(openingDate(day("2027-02-03"), span)).toEqual(day("2027-02-03"));
  });

  it("opens on the first day of classes before term, and the last after it, so the week is never empty by accident", () => {
    expect(openingDate(day("2026-11-24"), span)).toEqual(day("2027-01-11"));
    expect(openingDate(day("2027-05-02"), span)).toEqual(day("2027-04-12"));
  });

  it("opens on today when nothing is known about the term", () => {
    expect(openingDate(day("2026-11-24"), null)).toEqual(day("2026-11-24"));
  });
});

describe("teachingWeek", () => {
  const span = classSpan(winter2027, "1271");

  it("counts weeks from the week classes start", () => {
    expect(teachingWeek(day("2027-01-11"), span)).toBe(1);
    expect(teachingWeek(day("2027-01-17"), span)).toBe(1);
    expect(teachingWeek(day("2027-01-18"), span)).toBe(2);
    expect(teachingWeek(day("2027-04-12"), span)).toBe(14);
  });

  it("is null outside the term", () => {
    expect(teachingWeek(day("2027-01-10"), span)).toBeNull();
    expect(teachingWeek(day("2027-04-13"), span)).toBeNull();
  });
});
