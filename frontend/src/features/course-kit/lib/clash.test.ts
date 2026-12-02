import { describe, expect, it } from "vitest";
import type { Section } from "@/domain/section";
import { PLAN_A_CLASS_NUMBERS, section } from "../testing/sections";
import { clashesWith, conflictFor, planConflicts, sharedMeetingDays } from "./clash";

const planA = PLAN_A_CLASS_NUMBERS.map(section);
const codesOf = (sections: readonly Section[]) => sections.map((s) => `${s.courseId} ${s.code ?? ""}`);

describe("sharedMeetingDays", () => {
  it("finds the shared days when the minutes overlap: ECON 101 LEC 001 and MATH 135 LEC 001 on Mon and Wed", () => {
    expect(sharedMeetingDays(section(3104), section(5646))).toEqual([1, 3]);
  });

  it("does not count classes that only touch end to start", () => {
    const tenToEleventwenty = section(5607);
    const startsAtEleventwenty: Section = { ...section(5845), time: { start: "11:20", end: "12:50" } };
    expect(sharedMeetingDays(tenToEleventwenty, startsAtEleventwenty)).toEqual([]);
    expect(sharedMeetingDays(startsAtEleventwenty, tenToEleventwenty)).toEqual([]);
  });

  it("is date-aware: a one-day test clashes only with what meets on that date", () => {
    const mondayEvening: Section = { ...section(5646), time: { start: "18:30", end: "19:30" } };
    // MATH 135 TST 201 sits on Monday Feb 22 only.
    expect(sharedMeetingDays(section(5675), mondayEvening)).toEqual([1]);
    const endedInJanuary: Section = {
      ...mondayEvening,
      dates: { start: { year: 2027, month: 1, day: 11 }, end: { year: 2027, month: 1, day: 31 } },
    };
    expect(sharedMeetingDays(section(5675), endedInJanuary)).toEqual([]);
  });

  it("treats a section without dates as meeting all term", () => {
    expect(sharedMeetingDays(section(5675), { ...section(5646), time: { start: "19:00", end: "20:00" }, dates: null })).toEqual([1]);
  });

  it("never clashes a section that has no set time (online, or days with time TBA)", () => {
    expect(sharedMeetingDays(section(4904), section(5607))).toEqual([]);
    expect(sharedMeetingDays({ ...section(5845), time: null, meeting: "daysOnly" }, section(5607))).toEqual([]);
  });
});

describe("clashesWith (DESIGN-SPEC m.2)", () => {
  it("lists what an unplanned section meets with in the plan", () => {
    const [clash] = clashesWith(section(5999), planA);
    expect(clash === undefined ? null : [codesOf([clash.other]), clash.days]).toEqual([["MATH 135 LEC 001"], [5]]);
  });

  it("leaves out a second section of a planned course of the same type: that is a swap", () => {
    // MATH 135 TUT 102 meets with TUT 101 (planned, same type) and with CS 479 LEC 003.
    expect(codesOf(clashesWith(section(6246), planA).map((clash) => clash.other))).toEqual(["CS 479 LEC 003"]);
  });

  it("never reports a section against itself", () => {
    expect(clashesWith(section(5646), planA)).toEqual([]);
  });

  it("finds nothing for a section that fits", () => {
    expect(clashesWith(section(5998), planA)).toEqual([]);
  });
});

describe("planConflicts", () => {
  it("finds Plan A’s one conflict, CS 479 LEC 003 and MATH 135 TUT 101 on Monday, as 01", () => {
    const conflicts = planConflicts(planA);
    expect(conflicts.map((conflict) => [conflict.number, codesOf([conflict.a, conflict.b]), conflict.days])).toEqual([
      [1, ["MATH 135 TUT 101", "CS 479 LEC 003"], [1]],
    ]);
  });

  it("numbers conflicts by the first day they share, then by the earlier start", () => {
    // A Tuesday clash and a Monday clash: Monday's is 01 wherever it sits in the plan.
    const plan = [section(5607), { ...section(5845), time: { start: "10:30", end: "11:50" } }, section(8503), section(6247)];
    expect(planConflicts(plan).map((conflict) => [conflict.number, conflict.days[0]])).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it("names the other section of a planned section’s conflict, from either side", () => {
    const conflicts = planConflicts(planA);
    expect(codesOf([conflictFor(8503, conflicts)?.other ?? section(5607)])).toEqual(["MATH 135 TUT 101"]);
    expect(conflictFor(6247, conflicts)?.number).toBe(1);
    expect(conflictFor(5607, conflicts)).toBeNull();
  });
});
