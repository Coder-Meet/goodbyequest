import { describe, expect, it } from "vitest";
import { termFromCode, termLabel } from "./terms";

describe("termFromCode", () => {
  it("reads the season, year and label", () => {
    expect(termFromCode("1271")).toMatchObject({ code: "1271", season: "Winter", year: 2027, label: "Winter 2027" });
    expect(termFromCode("1265")).toMatchObject({ season: "Spring", year: 2026, label: "Spring 2026" });
    expect(termFromCode("1259")).toMatchObject({ season: "Fall", year: 2025, label: "Fall 2025" });
  });

  it("works out nominal lecture dates that match the API’s Winter 2026 dates (SC-57)", () => {
    expect(termFromCode("1261")).toMatchObject({
      start: { year: 2026, month: 1, day: 5 },
      end: { year: 2026, month: 4, day: 6 },
    });
    expect(termFromCode("1265")?.start).toEqual({ year: 2026, month: 5, day: 4 });
    expect(termFromCode("1269")?.start).toEqual({ year: 2026, month: 9, day: 9 });
  });

  it.each(["", "1263", "12715", "abcd", "Winter 2027"])("gives null for %j", (code) => {
    expect(termFromCode(code)).toBeNull();
  });
});

describe("termLabel (G-14)", () => {
  const terms = [{ code: "1271", label: "Winter 2027 (current)" }];

  it("prefers the server’s label, then works one out, and never shows a raw code", () => {
    expect(termLabel("1271", terms)).toBe("Winter 2027 (current)");
    expect(termLabel("1261", terms)).toBe("Winter 2026");
    expect(termLabel("1270", terms)).toBe("Unknown term");
    expect(termLabel(null, terms)).toBe("Unknown term");
  });
});
