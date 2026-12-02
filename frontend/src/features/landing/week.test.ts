import { describe, expect, it } from "vitest";
import { type PrintedSection, sectionByClass } from "./snapshot";
import { clock, conflictsOf, hoursFrom, meetingLabel, meetingsOf, timeRange, withoutTime } from "./week";

const section = (overrides: Partial<PrintedSection>): PrintedSection => ({ ...sectionByClass(6073), ...overrides });

describe("meetingsOf", () => {
  it("makes a block for each weekday a timed section meets, in minutes", () => {
    expect(meetingsOf([sectionByClass(5646)]).map(({ day, start, end }) => [day, start, end])).toEqual([
      [1, 810, 860],
      [3, 810, 860],
      [5, 810, 860],
    ]);
  });

  it("leaves out sections with no time, which go on the shelf instead", () => {
    const online = sectionByClass(4904);
    expect(meetingsOf([online])).toEqual([]);
    expect(withoutTime([sectionByClass(6073), online])).toEqual([online]);
  });

  it("draws only Monday to Friday", () => {
    expect(meetingsOf([section({ days: [0, 6, 2] })]).map((meeting) => meeting.day)).toEqual([2]);
  });
});

describe("conflictsOf", () => {
  const at = (classNumber: number, days: PrintedSection["days"], start: string, end: string) =>
    section({ classNumber, days, time: { start, end } });

  it("finds two blocks that overlap on a shared day, with the overlap", () => {
    const [conflict, ...rest] = conflictsOf([at(1, [1, 3], "16:00", "17:20"), at(2, [1], "16:30", "18:00")]);
    expect(rest).toEqual([]);
    expect(conflict).toMatchObject({ day: 1, start: 990, end: 1040 });
    expect(conflict?.first.section.classNumber).toBe(1);
    expect(conflict?.second.section.classNumber).toBe(2);
  });

  it("does not count a class that ends when the next one starts, or one on another day", () => {
    expect(conflictsOf([at(1, [1], "10:00", "11:20"), at(2, [1], "11:20", "12:00"), at(3, [2], "10:00", "11:20")])).toEqual([]);
  });
});

describe("the words and numbers a block prints", () => {
  it("writes times on a 24-hour clock, and ranges with an en dash", () => {
    expect(clock(0)).toBe("00:00");
    expect(clock(630)).toBe("10:30");
    expect(timeRange(600, 680)).toBe("10:00–11:20");
  });

  it("names a block in full for screen readers (DESIGN-SPEC j)", () => {
    const [monday] = meetingsOf([sectionByClass(6073)]);
    if (monday === undefined) throw new Error("CS 479 LEC 001 meets on Monday.");
    expect(meetingLabel(monday)).toBe("CS 479 LEC 001, Mon 10:00 to 11:20, 68 of 68 seats taken, full");
    const [tuesday] = meetingsOf([sectionByClass(5607)]);
    if (tuesday === undefined) throw new Error("CS 341 LEC 001 meets on Tuesday.");
    expect(meetingLabel(tuesday)).toBe("CS 341 LEC 001, Tue 10:00 to 11:20, 73 of 81 seats taken, nearly full");
  });

  it("places a block in hours from the top of its week", () => {
    expect(hoursFrom(600, 8)).toBe(2);
    expect(hoursFrom(990, 9)).toBe(7.5);
  });
});
