import { describe, expect, it } from "vitest";
import { rowAt, rowOffsets, rowRuns, windowRun } from "./rowWindow";

describe("rowOffsets and rowAt", () => {
  it("puts each row after the ones above it and ends at the list's height", () => {
    expect([...rowOffsets([61, 120, 89])]).toEqual([0, 61, 181, 270]);
    expect([...rowOffsets([])]).toEqual([0]);
  });

  it("finds the row holding a pixel, and the first or last row past either end", () => {
    const offsets = rowOffsets([61, 120, 89]);
    expect([0, 60, 61, 180, 181, 269].map((y) => rowAt(offsets, y))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(rowAt(offsets, -500)).toBe(0);
    expect(rowAt(offsets, 10_000)).toBe(2);
  });
});

describe("windowRun", () => {
  const offsets = rowOffsets(Array.from({ length: 3000 }, () => 100));

  it("draws the rows the view and its overscan reach, and a few more on each side", () => {
    // View 50,000 to 50,800; overscan 800 reaches 49,200 to 51,599: rows 492 to 515, then 2 more each side.
    expect(windowRun(offsets, { top: 50_000, bottom: 50_800 }, { overscanPx: 800, overscanRows: 2 })).toEqual({ start: 490, end: 517 });
  });

  it("stops at the ends of the list", () => {
    expect(windowRun(offsets, { top: -300, bottom: 500 }, { overscanPx: 800, overscanRows: 2 })).toEqual({ start: 0, end: 14 });
    expect(windowRun(offsets, { top: 299_500, bottom: 300_300 }, { overscanPx: 800, overscanRows: 2 })).toEqual({ start: 2985, end: 2999 });
  });

  it("draws nothing for an empty list", () => {
    expect(windowRun(rowOffsets([]), { top: 0, bottom: 800 }, { overscanPx: 800, overscanRows: 2 })).toBeNull();
  });
});

describe("rowRuns: the row holding keyboard focus stays drawn, with its neighbours", () => {
  const around = { start: 490, end: 517 };
  const list = { overscanRows: 2, count: 3000 };

  it("is the window alone when focus is nowhere in the list, in the window, or near enough to join it", () => {
    expect(rowRuns(around, null, list)).toEqual([around]);
    expect(rowRuns(around, 500, list)).toEqual([around]);
    expect(rowRuns(around, 519, list)).toEqual([{ start: 490, end: 521 }]);
    expect(rowRuns(around, 487, list)).toEqual([{ start: 485, end: 517 }]);
  });

  it("adds the focused row and two rows each side as a run of their own, in page order, when the list was scrolled away", () => {
    expect(rowRuns(around, 12, list)).toEqual([{ start: 10, end: 14 }, around]);
    expect(rowRuns(around, 2400, list)).toEqual([around, { start: 2398, end: 2402 }]);
  });

  it("keeps that run inside the list", () => {
    expect(rowRuns(around, 0, list)).toEqual([{ start: 0, end: 2 }, around]);
    expect(rowRuns(around, 2999, list)).toEqual([around, { start: 2997, end: 2999 }]);
  });

  it("draws nothing for an empty list", () => {
    expect(rowRuns(null, 3, list)).toEqual([]);
  });
});
