import { describe, expect, it } from "vitest";
import { scheduleResponseSchema, schedulesResponseSchema } from "@/api/schemas/schedules";
import synthetic from "@/demo/fixtures/authed/schedule-synthetic-rooms-warnings-commutes.json";
import schedules from "@/demo/fixtures/authed/schedules.json";
import { buildSchedule, buildScheduleSection } from "@/test/factories";
import { normalizeSchedule, toAddSectionRequest } from "./schedule";
import { normalizeSection } from "./section";

const [backup, planA] = schedulesResponseSchema.parse(schedules).map(normalizeSchedule);

describe("normalizeSchedule", () => {
  it("keeps one entry per section with its row id, and the server’s conflict text", () => {
    expect(planA).toMatchObject({ id: 412, name: "Plan A", termCode: "1271", totalCredits: null });
    expect(planA?.entries).toHaveLength(7);
    expect(planA?.entries[1]).toMatchObject({ rowId: 5311, courseTitle: "Algorithms", section: { classNumber: 5607 } });
    expect(planA?.conflicts).toEqual(["CS 479 (3) conflicts with MATH 135 (101) on M"]);
  });

  it("keeps the reworked backend’s credit total as it comes: null while any course’s credits are unknown, never 0 for unknown", () => {
    const read = (total: number | null) => normalizeSchedule(scheduleResponseSchema.parse(buildSchedule({ total_credits: total }))).totalCredits;
    expect(read(null)).toBeNull();
    expect(read(1)).toBe(1);
    expect(normalizeSchedule(scheduleResponseSchema.parse(buildSchedule({ courses: [], total_credits: 0 }))).totalCredits).toBe(0);
    expect(scheduleResponseSchema.safeParse({ ...buildSchedule({ courses: [buildScheduleSection()] }), total_credits: "0.5" }).success).toBe(false);
  });

  it("reads times sent as HH:MM:SS and as HH:MM the same way (B6)", () => {
    const withSeconds = planA?.entries.find((entry) => entry.section.classNumber === 5607);
    const withoutSeconds = backup?.entries.find((entry) => entry.section.classNumber === 6073);
    expect(withSeconds?.section.time).toEqual({ start: "10:00", end: "11:20" });
    expect(withoutSeconds?.section.time).toEqual({ start: "10:00", end: "11:20" });
  });

  it("keeps a section with days and no time off the grid, and online sections as online (SC-25)", () => {
    const econ = planA?.entries.find((entry) => entry.section.courseId === "ECON 101");
    expect(econ?.section).toMatchObject({ days: [1, 3], time: null, meeting: "daysOnly" });
    expect(backup?.entries.filter((entry) => entry.section.meeting === "online")).toHaveLength(3);
  });

  it("reads walking times, with the day as a weekday", () => {
    const schedule = normalizeSchedule(scheduleResponseSchema.parse(synthetic));
    expect(schedule.commutes[0]).toEqual({
      fromCourse: "MATH 135",
      toCourse: "CS 479",
      from: { building: "MC", name: "Mathematics & Computer Building" },
      to: { building: "RCH", name: "J.R. Coutts Engineering Lecture Hall" },
      minutes: 11.1,
      gapMinutes: 10,
      day: 1,
      exceedsGap: true,
    });
    expect(schedule.warnings.length).toBeGreaterThan(0);
  });

  it("gives an unknown commute day no weekday rather than a guess", () => {
    const raw = scheduleResponseSchema.parse(synthetic);
    const [commute] = raw.commutes;
    if (commute === undefined) throw new Error("The fixture has no commutes");
    const schedule = normalizeSchedule({ ...raw, term: "", commutes: [{ ...commute, day: "Someday" }] });
    expect(schedule.commutes[0]?.day).toBeNull();
    expect(schedule.termCode).toBeNull();
  });
});

describe("toAddSectionRequest (AS-10)", () => {
  it("sends both ids and the section’s own data, and no dates", () => {
    const section = normalizeSection(5956, {
      course_id: "CS 135",
      section_code: "LEC 1",
      professor: "Zahra Ahmed",
      day_pattern: "TR",
      start_time: "08:30",
      end_time: "09:50",
      location: "UW MC 4020",
      seats_current: 127,
      seats_capacity: 125,
      date_start: "2026-01-05",
      date_end: "2026-04-06",
    });
    expect(toAddSectionRequest(section)).toEqual({
      section_id: 5956,
      course_id: "CS 135",
      section_code: "LEC 1",
      professor: "Zahra Ahmed",
      day_pattern: "TTh",
      start_time: "08:30",
      end_time: "09:50",
      location: "MC 4020",
      seats_current: 127,
      seats_capacity: 125,
    });
  });

  it("sends nothing it does not know rather than placeholders", () => {
    const section = normalizeSection(3104, {
      course_id: "ECON 101",
      section_code: "1",
      professor: "TBA",
      day_pattern: null,
      start_time: null,
      end_time: null,
      location: "UW U",
      seats_current: 0,
      seats_capacity: 0,
    });
    expect(toAddSectionRequest(section)).toMatchObject({ professor: null, day_pattern: null, start_time: null, location: null });
  });
});
