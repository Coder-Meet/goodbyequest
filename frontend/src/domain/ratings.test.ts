import { describe, expect, it } from "vitest";
import { ratingLevel, toPercent, toRating } from "./ratings";

describe("toRating", () => {
  it("treats 0 and missing values as no rating (CO-20)", () => {
    expect(toRating(0)).toBeNull();
    expect(toRating(null)).toBeNull();
    expect(toRating(undefined)).toBeNull();
    expect(toRating(Number.NaN)).toBeNull();
    expect(toRating(3.7)).toBe(3.7);
  });
});

describe("ratingLevel (CO-22)", () => {
  it.each([
    [4.6, "good"],
    [4, "good"],
    [3.99, "middling"],
    [3, "middling"],
    [2.9, "poor"],
    [0.5, "poor"],
    [0, null],
    [null, null],
  ] as const)("%j is %j", (value, level) => {
    expect(ratingLevel(value)).toBe(level);
  });
});

describe("toPercent (CD-20, PR-06)", () => {
  it("drops the -1 sentinel and keeps real percentages", () => {
    expect(toPercent(-1)).toBeNull();
    expect(toPercent(0)).toBe(0);
    expect(toPercent(87.5)).toBe(87.5);
    expect(toPercent(null)).toBeNull();
  });
});
