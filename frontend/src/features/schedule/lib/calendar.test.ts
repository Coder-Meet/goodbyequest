import { describe, expect, it } from "vitest";
import { day } from "../testing/sections";
import { daysBetween, monthWeeks, mondayOf, rangeLabel, shiftDate, weekDates, weekdayOf } from "./calendar";

describe("weeks and days", () => {
  it("knows the weekday of a date in any time zone", () => {
    expect(weekdayOf(day("2027-01-11"))).toBe(1);
    expect(weekdayOf(day("2027-01-17"))).toBe(0);
    expect(weekdayOf(day("2026-03-08"))).toBe(0); // the day clocks change in Waterloo
  });

  it("starts a week on Monday, as UW’s timetable does", () => {
    expect(mondayOf(day("2027-01-11"))).toEqual(day("2027-01-11"));
    expect(mondayOf(day("2027-01-17"))).toEqual(day("2027-01-11"));
    expect(mondayOf(day("2027-01-01"))).toEqual(day("2026-12-28"));
  });

  it("gives the dates of the visible days only, Monday first", () => {
    expect(weekDates(day("2027-01-13"), [1, 2, 3, 4, 5])).toEqual(["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"].map(day));
    expect(weekDates(day("2027-01-13"), [0, 6, 1])).toEqual(["2027-01-11", "2027-01-16", "2027-01-17"].map(day));
  });

  it("counts whole days between dates", () => {
    expect(daysBetween(day("2027-01-11"), day("2027-04-12"))).toBe(91);
    expect(daysBetween(day("2027-01-11"), day("2027-01-04"))).toBe(-7);
  });

  it("lays a month out in Monday-to-Sunday weeks from the week of the 1st to the week of the last day (SC-32)", () => {
    const weeks = monthWeeks(day("2027-01-20"));
    expect(weeks).toHaveLength(5);
    expect(weeks[0]?.[0]).toEqual(day("2026-12-28"));
    expect(weeks[4]?.[6]).toEqual(day("2027-01-31"));
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(monthWeeks(day("2027-02-10"))).toHaveLength(4); // Feb 2027 starts on a Monday and has 28 days
  });
});

describe("moving through the calendar (SC-16)", () => {
  it("moves by one day, seven days or one month", () => {
    expect(shiftDate(day("2027-01-11"), "day", 1)).toEqual(day("2027-01-12"));
    expect(shiftDate(day("2027-01-11"), "week", -1)).toEqual(day("2027-01-04"));
    expect(shiftDate(day("2027-01-31"), "month", 1)).toEqual(day("2027-02-28"));
    expect(shiftDate(day("2027-01-15"), "month", -1)).toEqual(day("2026-12-15"));
    expect(shiftDate(day("2026-12-15"), "month", 1)).toEqual(day("2027-01-15"));
  });
});

describe("the calendar bar’s label (SC-17, spec f)", () => {
  const weekdays = (iso: string) => weekDates(day(iso), [1, 2, 3, 4, 5]);

  it("names a day with its weekday", () => {
    expect(rangeLabel("day", day("2027-01-11"), [])).toBe("Mon Jan 11, 2027");
  });

  it("names a week by its visible days, across months and years", () => {
    expect(rangeLabel("week", day("2027-01-13"), weekdays("2027-01-13"))).toBe("Jan 11 – 15, 2027");
    expect(rangeLabel("week", day("2027-02-01"), weekdays("2027-01-29"))).toBe("Jan 25 – 29, 2027");
    expect(rangeLabel("week", day("2027-02-01"), weekDates(day("2027-02-01"), [1, 2, 3, 4, 5, 6, 0]))).toBe("Feb 1 – 7, 2027");
    expect(rangeLabel("week", day("2027-03-31"), weekdays("2027-03-31"))).toBe("Mar 29 – Apr 2, 2027");
    expect(rangeLabel("week", day("2026-12-30"), weekdays("2026-12-30"))).toBe("Dec 28, 2026 – Jan 1, 2027");
  });

  it("names a month in full", () => {
    expect(rangeLabel("month", day("2027-01-20"), [])).toBe("January 2027");
  });
});
