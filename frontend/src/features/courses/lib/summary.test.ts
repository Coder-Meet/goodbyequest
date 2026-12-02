import { describe, expect, it } from "vitest";
import { normalizeSection, type RawSectionFields, type Section } from "@/domain/section";
import { meetingLine, seatSummary } from "./summary";

let nextClass = 5000;

/** A Winter 2027 section as the API sends it, with only what a test cares about changed. */
function section(code: string | null, change: Partial<RawSectionFields> = {}): Section {
  nextClass += 1;
  return normalizeSection(nextClass, {
    course_id: "CS 341",
    section_code: code,
    professor: null,
    day_pattern: "TTh",
    start_time: "10:00",
    end_time: "11:20",
    location: "UW U",
    seats_current: 10,
    seats_capacity: 100,
    ...change,
  });
}

const seats = (current: number, capacity: number) => ({ seats_current: current, seats_capacity: capacity });

describe("the seat summary of a course row (DESIGN-SPEC e, Course row)", () => {
  it("counts the main type only, so an open test cannot make full lectures look open", () => {
    const summary = seatSummary([
      section("TST 201", { ...seats(10, 300), day_pattern: "M", start_time: "18:00", end_time: "19:50" }),
      section("LEC 001", seats(68, 68)),
      section("LEC 002", seats(70, 68)),
      section("LEC 003", seats(67, 67)),
    ]);
    expect(summary).toEqual({ kind: "allFull", total: 3, noun: "lectures" });
  });

  it("says how many of the main type have room, under the best status among them", () => {
    expect(seatSummary([section("LEC 001", seats(73, 81)), section("LEC 002", seats(10, 81)), section("LEC 003", seats(81, 81))])).toEqual({
      kind: "withRoom",
      tone: "open",
      withRoom: 2,
      total: 3,
      noun: "lectures",
    });
    expect(seatSummary([section("LEC 001", seats(75, 81)), section("LEC 002", seats(81, 81)), section("TUT 101", seats(1, 90))])).toMatchObject({
      kind: "withRoom",
      tone: "nearlyFull",
      withRoom: 1,
      total: 2,
    });
  });

  it("gives a lone section its own status and numbers", () => {
    const only = section("LEC 081", { ...seats(245, 300), day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" });
    expect(seatSummary([only])).toEqual({ kind: "single", section: only });
  });

  it("says when none has room but some have no seat counts, and when none has counts", () => {
    expect(seatSummary([section("LEC 001", seats(68, 68)), section("LEC 002", seats(0, 0))])).toEqual({ kind: "someFull", full: 1, total: 2, noun: "lectures" });
    expect(seatSummary([section("LEC 001", seats(0, 0)), section("LEC 002", seats(0, 0))])).toEqual({ kind: "unknown", total: 2, noun: "lectures" });
  });

  it("names the type in the singular for one, and untyped or unnamed sections as sections", () => {
    expect(seatSummary([section("TST 201"), section("TST 201", seats(100, 100))])).toMatchObject({ noun: "tests" });
    expect(seatSummary([section("101"), section("102")])).toMatchObject({ noun: "sections" });
    expect(seatSummary([section("PRJ 001"), section("PRJ 002")])).toMatchObject({ noun: "PRJ sections" });
    expect(seatSummary([section("LEC 001"), section("TUT 101"), section("TUT 102")])).toMatchObject({ total: 1, noun: "lecture" });
  });

  it("has nothing to say for no sections", () => {
    expect(seatSummary([])).toBeNull();
  });
});

describe("when a course meets, in words (hover pays out the meeting pattern)", () => {
  it("gives one clause per type, in UW’s order, with the days and the span of times", () => {
    const line = meetingLine([
      section("TST 201", { day_pattern: "M", start_time: "19:00", end_time: "20:50" }),
      section("TUT 101", { day_pattern: "M", start_time: "16:00", end_time: "17:20" }),
      section("LEC 001", { day_pattern: "MWF", start_time: "13:30", end_time: "14:20" }),
      section("LEC 002", { day_pattern: "MWF", start_time: "12:30", end_time: "13:20" }),
      section("LEC 081", { day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" }),
    ]);
    expect(line).toBe("Lectures Mon Wed Fri, 12:30 to 14:20 · 1 online · Tutorial Mon 16:00–17:20 · Test Mon 19:00–20:50");
  });

  it("joins the days of different sections of a type, Monday first", () => {
    const line = meetingLine([
      section("TUT 101", { day_pattern: "F", start_time: "10:30", end_time: "11:20" }),
      section("TUT 102", { day_pattern: "Th", start_time: "14:30", end_time: "15:20" }),
    ]);
    expect(line).toBe("Tutorials Thu Fri, 10:30 to 15:20");
  });

  it("says online sections have no meeting time, and posted days without times are not posted", () => {
    const online = { day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" };
    expect(meetingLine([section("LEC 081", online)])).toBe("Online lecture, no meeting time");
    expect(meetingLine([section("LEC 081", online), section("LEC 082", online)])).toBe("2 online lectures, no meeting time");
    expect(meetingLine([section("LEC 001", { start_time: null, end_time: null })])).toBe("Lecture, times not posted");
    expect(meetingLine([section("101", { start_time: null, end_time: null }), section("102")])).toBe("Sections Tue Thu 10:00–11:20");
  });

  it("is null for no sections", () => {
    expect(meetingLine([])).toBeNull();
  });
});
