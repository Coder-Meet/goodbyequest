import { describe, expect, it } from "vitest";
import { budgetLevel, formatUsd, shareOf, toBudget, toCents } from "./budget";

describe("toCents", () => {
  it.each([
    { usd: 0, cents: 0 },
    { usd: 0.0018, cents: 0 },
    { usd: 0.29, cents: 29 },
    { usd: 0.57, cents: 57 },
    { usd: 1.005, cents: 100 },
    { usd: 4.41, cents: 441 },
    { usd: 4.9999, cents: 499 },
    { usd: 5, cents: 500 },
    { usd: 1234.5678, cents: 123_456 },
  ])("reads $usd dollars as $cents cents, rounded down from the server’s four decimals", ({ usd, cents }) => {
    expect(toCents(usd)).toBe(cents);
  });

  it("never goes below zero", () => {
    expect(toCents(-0.5)).toBe(0);
  });
});

describe("formatUsd", () => {
  it.each([
    { cents: 0, text: "$0.00" },
    { cents: 7, text: "$0.07" },
    { cents: 59, text: "$0.59" },
    { cents: 500, text: "$5.00" },
    { cents: 123_456, text: "$1,234.56" },
  ])("writes $cents cents as $text", ({ cents, text }) => {
    expect(formatUsd(cents)).toBe(text);
  });
});

describe("budgetLevel (ST-07, ST-08)", () => {
  it.each([
    { used: 0, limit: 5, level: "normal" },
    { used: 2.5, limit: 5, level: "normal" },
    { used: 2.5001, limit: 5, level: "caution" },
    { used: 4, limit: 5, level: "caution" },
    { used: 4.0001, limit: 5, level: "high" },
    { used: 4.9999, limit: 5, level: "high" },
    { used: 5, limit: 5, level: "reached" },
    { used: 6.2, limit: 5, level: "reached" },
  ] as const)("calls a spend of $used dollars against $limit $level", ({ used, limit, level }) => {
    expect(budgetLevel({ used, limit })).toBe(level);
  });

  it("treats a limit of 0 as reached, whatever was spent (BUG-50)", () => {
    expect(budgetLevel({ used: 0, limit: 0 })).toBe("reached");
    expect(budgetLevel({ used: 1, limit: -1 })).toBe("reached");
  });
});

describe("shareOf", () => {
  it.each([
    { used: 0, limit: 30, share: 0 },
    { used: 3, limit: 30, share: 0.1 },
    { used: 30, limit: 30, share: 1 },
    { used: 45, limit: 30, share: 1 },
    { used: -1, limit: 30, share: 0 },
  ])("fills $used of $limit to $share", ({ used, limit, share }) => {
    expect(shareOf({ used, limit })).toBeCloseTo(share);
  });

  it("fills the meter, never divides by zero, when there is no limit (BUG-50)", () => {
    expect(shareOf({ used: 0, limit: 0 })).toBe(1);
  });
});

describe("toBudget", () => {
  it("rounds both figures down, so neither the spend nor what is left is overstated", () => {
    const { share, ...figures } = toBudget({ used: 4.4149, limit: 5, remaining: 0.5851 });
    expect(figures).toEqual({ level: "high", spentCents: 441, leftCents: 58, limitCents: 500, spentUnderACent: false });
    expect(share).toBeCloseTo(0.883, 3);
  });

  it("knows a spend under a cent from no spend at all", () => {
    expect(toBudget({ used: 0.0018, limit: 5, remaining: 4.9982 }).spentUnderACent).toBe(true);
    expect(toBudget({ used: 0, limit: 5, remaining: 5 }).spentUnderACent).toBe(false);
    expect(toBudget({ used: 0.01, limit: 5, remaining: 4.99 }).spentUnderACent).toBe(false);
  });
});
