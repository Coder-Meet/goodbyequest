import { describe, expect, it } from "vitest";
import { day } from "../testing/sections";
import { barNote } from "./barNote";

const span = { start: day("2027-01-11"), end: day("2027-04-12"), posted: true };
const base = { mode: "week", date: day("2027-01-11"), span, fit: true, hours: { from: 8, to: 19 } } as const;

describe("barNote (spec f, SC-29, SC-57)", () => {
  it("numbers the week and says when classes run", () => {
    expect(barNote(base)).toBe("Week 1 · classes run Jan 11 to Apr 12");
    expect(barNote({ ...base, date: day("2027-01-20") })).toBe("Week 2 · classes run Jan 11 to Apr 12");
  });

  it("starts with a capital when the class dates stand alone, as in Month or outside the term", () => {
    expect(barNote({ ...base, mode: "month" })).toBe("Classes run Jan 11 to Apr 12");
    expect(barNote({ ...base, date: day("2026-12-28") })).toBe("Classes run Jan 11 to Apr 12");
  });

  it("gives the day its week only, and the chosen hours in place of the dates with Fit off", () => {
    expect(barNote({ ...base, mode: "day" })).toBe("Week 1");
    expect(barNote({ ...base, fit: false, hours: { from: 8, to: 16 } })).toBe("Week 1 · 08:00–16:00");
    expect(barNote({ ...base, mode: "month", fit: false, hours: { from: 9, to: 24 } })).toBe("09:00–Midnight");
  });

  it("prints neither a week nor dates from the term code’s nominal dates", () => {
    expect(barNote({ ...base, span: { ...span, start: day("2027-01-04"), posted: false } })).toBeNull();
    expect(barNote({ ...base, span: null })).toBeNull();
  });
});
