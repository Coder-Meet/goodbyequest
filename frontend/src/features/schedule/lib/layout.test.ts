import { describe, expect, it } from "vitest";
import { gridHours, isOutside, placeSideBySide } from "./layout";

const at = (start: string, end: string) => {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return { start: minutes(start), end: minutes(end) };
};

describe("placeSideBySide (SC-27, SC-28, BUG-42)", () => {
  it("gives a class with nothing beside it the whole day", () => {
    expect(placeSideBySide([at("10:00", "11:00"), at("12:00", "13:00")])).toEqual([
      { column: 0, columns: 1 },
      { column: 0, columns: 1 },
    ]);
  });

  it("puts two overlapping classes side by side", () => {
    expect(placeSideBySide([at("16:00", "17:20"), at("16:00", "17:20")])).toEqual([
      { column: 0, columns: 2 },
      { column: 1, columns: 2 },
    ]);
  });

  it("keeps all three of a chain fully visible: A 10:00–11:00, B 10:30–11:30, C 11:00–12:00", () => {
    const [a, b, c] = placeSideBySide([at("10:00", "11:00"), at("10:30", "11:30"), at("11:00", "12:00")]);
    expect(a).toEqual({ column: 0, columns: 2 });
    expect(b).toEqual({ column: 1, columns: 2 });
    expect(c).toEqual({ column: 0, columns: 2 });
    // No two items that overlap share a column, and every item has the same width.
  });

  it("never lets overlapping items share a column, whatever the order they arrive in", () => {
    const items = [at("09:00", "12:00"), at("09:30", "10:00"), at("10:00", "11:30"), at("11:00", "11:50"), at("13:00", "14:00"), at("09:45", "10:15")];
    const placed = placeSideBySide(items);
    items.forEach((x, i) =>
      items.forEach((y, j) => {
        if (i !== j && x.start < y.end && y.start < x.end) expect(placed[i]?.column).not.toBe(placed[j]?.column);
      }),
    );
    expect(placed[4]).toEqual({ column: 0, columns: 1 });
    expect(new Set(placed.slice(0, 4).map((placement) => placement.columns))).toEqual(new Set([3]));
  });

  it("does not count classes that only touch as overlapping", () => {
    expect(placeSideBySide([at("10:00", "11:20"), at("11:20", "12:00")])).toEqual([
      { column: 0, columns: 1 },
      { column: 0, columns: 1 },
    ]);
  });

  it("gives a class that starts when a side-by-side pair ends the whole day again", () => {
    const [a, b, c] = placeSideBySide([at("10:00", "11:00"), at("10:00", "11:00"), at("11:00", "12:00")]);
    expect(a).toEqual({ column: 0, columns: 2 });
    expect(b).toEqual({ column: 1, columns: 2 });
    expect(c).toEqual({ column: 0, columns: 1 });
  });
});

describe("gridHours (SC-29)", () => {
  const chosen = { from: 8, to: 19 };

  it("grows to hold an early or late class, rounding out to whole hours", () => {
    expect(gridHours(chosen, [at("07:30", "08:20"), at("18:30", "21:20")], true)).toEqual({ from: 7, to: 22 });
  });

  it("never draws fewer hours than the student chose", () => {
    expect(gridHours(chosen, [at("10:00", "11:00")], true)).toEqual(chosen);
    expect(gridHours(chosen, [], true)).toEqual(chosen);
  });

  it("stops at midnight", () => {
    expect(gridHours(chosen, [at("22:00", "23:50")], true)).toEqual({ from: 8, to: 24 });
  });

  it("keeps the chosen hours exactly when Fit to my classes is off, and says which classes fall outside", () => {
    const hours = { from: 9, to: 16 };
    expect(gridHours(hours, [at("16:00", "17:20")], false)).toEqual(hours);
    expect(isOutside(at("16:00", "17:20"), hours)).toBe(true);
    expect(isOutside(at("08:30", "09:20"), hours)).toBe(true);
    expect(isOutside(at("10:00", "11:20"), hours)).toBe(false);
    expect(isOutside(at("15:00", "16:00"), hours)).toBe(false);
  });
});
