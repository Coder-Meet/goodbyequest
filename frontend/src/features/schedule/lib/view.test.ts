import { describe, expect, it } from "vitest";
import { addedDays, DEFAULT_VIEW, END_HOURS, fromLegacyView, hourLabel, START_HOURS, storedViewSchema, UNSET_VIEW, validHours, viewOf, visibleDays } from "./view";

describe("the days a week shows (SC-26, SC-30, SC-31)", () => {
  it("shows the chosen days, Monday first", () => {
    expect(visibleDays("weekdays", [])).toEqual([1, 2, 3, 4, 5]);
    expect(visibleDays("monToSat", [])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(visibleDays("everyDay", [])).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("adds a day a class meets on by itself, so no class is ever on a hidden day", () => {
    expect(visibleDays("weekdays", [1, 6])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(visibleDays("weekdays", [0])).toEqual([1, 2, 3, 4, 5, 0]);
    expect(addedDays("weekdays", [1, 3, 6])).toEqual([6]);
    expect(addedDays("everyDay", [1, 3, 6])).toEqual([]);
  });
});

describe("hours (SC-30, SC-31, BUG-42)", () => {
  it("offers start hours 6 to 17 and end hours 13 to midnight", () => {
    expect(START_HOURS).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(END_HOURS).toEqual([13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
  });

  it("calls the end of the day midnight, never 12 PM", () => {
    expect(hourLabel(24)).toBe("Midnight");
    expect(hourLabel(8)).toBe("08:00");
    expect(hourLabel(19)).toBe("19:00");
  });

  it("keeps the start before the end and both inside the offered ranges", () => {
    expect(validHours({ from: 17, to: 13 })).toEqual({ from: 17, to: 18 });
    expect(validHours({ from: 2, to: 30 })).toEqual({ from: 6, to: 24 });
    expect(validHours({ from: 9, to: 16 })).toEqual({ from: 9, to: 16 });
  });
});

describe("stored settings (SC-48, SC-50, BUG-43)", () => {
  it("reads well-formed settings as they were", () => {
    const stored = { mode: "month", days: "everyDay", hours: { from: 9, to: 16 }, fit: false, labels: { section: false, time: true, seats: true, room: false, instructor: true } };
    expect(storedViewSchema.parse(stored)).toEqual(stored);
  });

  it("keeps the good fields of a malformed entry and replaces the bad ones with defaults, so the page still renders", () => {
    expect(storedViewSchema.parse({ mode: "agenda", days: "everyDay", hours: { from: "8" }, fit: "yes", labels: null })).toEqual({
      ...UNSET_VIEW,
      days: "everyDay",
    });
    expect(storedViewSchema.parse({ hours: { from: 18, to: 9 } }).hours).toEqual({ from: 17, to: 18 });
    expect(storedViewSchema.parse("garbage")).toEqual(UNSET_VIEW);
  });

  it("carries the old app’s settings over: view, days, hours and the Prof and Room toggles", () => {
    expect(fromLegacyView({ viewMode: "day", visibleDays: [1, 2, 3, 4, 5, 6], startHour: 7, endHour: 24, showProfessor: false, showLocation: true })).toEqual({
      ...DEFAULT_VIEW,
      mode: "day",
      days: "monToSat",
      hours: { from: 7, to: 24 },
      labels: { ...DEFAULT_VIEW.labels, instructor: false, room: true },
    });
    expect(fromLegacyView({ visibleDays: [0, 1] }).days).toBe("everyDay");
    expect(fromLegacyView({})).toEqual(UNSET_VIEW);
  });

  it("uses the device’s mode until the student picks one, and theirs after", () => {
    expect(viewOf(null, "day")).toEqual({ ...DEFAULT_VIEW, mode: "day" });
    expect(viewOf({ ...UNSET_VIEW, fit: false }, "week")).toEqual({ ...DEFAULT_VIEW, fit: false, mode: "week" });
    expect(viewOf({ ...UNSET_VIEW, mode: "month" }, "day").mode).toBe("month");
  });
});
