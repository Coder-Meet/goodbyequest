import { describe, expect, it } from "vitest";
import { planConflicts } from "@/features/course-kit";
import { day, section } from "../testing/sections";
import { dayColumn } from "./week";

const dates = { date_start: "2027-01-11", date_end: "2027-04-12" };
const cs479 = section(8503, { course_id: "CS 479", section_code: "LEC 003", day_pattern: "MW", start_time: "16:00", end_time: "17:20", ...dates });
const tut = section(6247, { course_id: "MATH 135", section_code: "TUT 101", day_pattern: "M", start_time: "16:00", end_time: "17:20", ...dates });
const econ = section(3105, { course_id: "ECON 101", section_code: "LEC 002", day_pattern: "MW", start_time: "14:30", end_time: "15:50", ...dates });
const plan = [econ, cs479, tut];
const proposal = section(6073, { course_id: "CS 479", section_code: "LEC 001", day_pattern: "MW", start_time: "10:00", end_time: "11:20", ...dates });

describe("dayColumn", () => {
  const monday = dayColumn(day("2027-01-11"), plan, [{ section: proposal, number: 1, replaces: 8503 }], planConflicts(plan));

  it("draws the date’s classes and the proposals that would meet then", () => {
    expect(monday.blocks.map((block) => [block.section.classNumber, block.proposal])).toEqual([
      [3105, null],
      [8503, null],
      [6247, null],
      [6073, 1],
    ]);
  });

  it("puts conflict 01's two blocks side by side, ringed, with the hatch on the edges that meet, and its tag between them (SC-27)", () => {
    const [, left, right] = monday.blocks;
    expect(left).toMatchObject({ placement: { column: 0, columns: 2 }, conflict: { number: 1, hatch: "r" } });
    expect(right).toMatchObject({ placement: { column: 1, columns: 2 }, conflict: { number: 1, hatch: "l" } });
    expect(monday.marks).toEqual([{ number: 1, start: 960, left: 0.5 }]);
    expect(monday.conflicts).toEqual([1]);
  });

  it("never marks a proposal or a class without a conflict", () => {
    expect(monday.blocks[0]?.conflict).toBeNull();
    expect(monday.blocks[3]?.conflict).toBeNull();
  });

  it("has no conflict on a date where only one of the pair meets", () => {
    const wednesday = dayColumn(day("2027-01-13"), plan, [], planConflicts(plan));
    expect(wednesday.conflicts).toEqual([]);
    expect(wednesday.blocks.every((block) => block.conflict === null && block.placement.columns === 1)).toBe(true);
  });

  it("hatches both edges of a block between two conflicts", () => {
    const a = section(1, { course_id: "A 100", day_pattern: "T", start_time: "10:00", end_time: "11:00" });
    const b = section(2, { course_id: "B 100", day_pattern: "T", start_time: "10:00", end_time: "11:00" });
    const c = section(3, { course_id: "C 100", day_pattern: "T", start_time: "10:30", end_time: "11:30" });
    const tuesday = dayColumn(day("2027-01-12"), [a, b, c], [], planConflicts([a, b, c]));
    expect(tuesday.blocks.map((block) => block.conflict?.hatch)).toEqual(["r", "lr", "l"]);
    expect(tuesday.conflicts).toEqual([1, 2, 3]);
  });
});
