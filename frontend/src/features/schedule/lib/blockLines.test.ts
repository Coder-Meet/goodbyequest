import { describe, expect, it } from "vitest";
import { BLOCK_PX, blockHeight, dayForm, weekLines, type WeekLine } from "./blockLines";

/**
 * schedule.css as written. Vitest empties CSS imports, `?raw` included, and the app's TypeScript has
 * no Node types, so this reaches Node's fs the way src/lib/publicAssets.test.ts does.
 */
interface NodeRuntime {
  process: { getBuiltinModule: (name: "node:fs") => { readFileSync: (path: URL, encoding: "utf8") => string } };
}
const { readFileSync } = (globalThis as unknown as NodeRuntime).process.getBuiltinModule("node:fs");
// Held in a variable: Vite rewrites `new URL("…", import.meta.url)` into an asset address.
const testFile = import.meta.url;
const css = readFileSync(new URL("../schedule.css", testFile), "utf8");

// CS 479 LEC 001 as the owner saw it on 2026-12-01: rooms and instructors posted.
const posted: Partial<Record<WeekLine, string>> = { code: "CS 479", section: "LEC 001", time: "10:00–11:20", where: "MC 4061 · Jeff Orchard" };

describe("weekLines: what a week block prints (owner report 2026-12-01)", () => {
  it("prints the code and section in 50 minutes, adds the time from 70, and the room and instructor from 80", () => {
    const lines = (minutes: number) => weekLines(minutes, "full", posted).lines;
    expect(lines(50)).toEqual(["code", "section"]);
    expect(lines(60)).toEqual(["code", "section"]);
    expect(lines(70)).toEqual(["code", "section", "time"]);
    expect(lines(80)).toEqual(["code", "section", "time", "where"]);
    expect(lines(110)).toEqual(["code", "section", "time", "where"]);
  });

  it("never prints more than the block holds, at any length", () => {
    const { padding, code, line } = BLOCK_PX.week;
    for (let minutes = 30; minutes <= 180; minutes += 5) {
      const printed = weekLines(minutes, "full", { ...posted, seats: "68/68 Full", proposed: "Proposed" }).lines;
      expect(code + (printed.length - 1) * line + padding, `${minutes} minutes`).toBeLessThanOrEqual(blockHeight(minutes, BLOCK_PX.hour));
    }
  });

  it("keeps the code even when nothing else fits", () => {
    expect(weekLines(20, "full", posted).lines).toEqual(["code"]);
  });

  it("gives the spec’s lines the height first: Proposed before the room, the seats the student asked for before the room", () => {
    expect(weekLines(80, "full", { ...posted, proposed: "Proposed" }).lines).toEqual(["code", "section", "time", "proposed"]);
    expect(weekLines(110, "full", { ...posted, proposed: "Proposed" }).lines).toEqual(["code", "section", "time", "where", "proposed"]);
    expect(weekLines(80, "full", { ...posted, seats: "68/68 Full" }).lines).toEqual(["code", "section", "time", "seats"]);
  });

  it("moves the next line up when a label is off", () => {
    expect(weekLines(50, "full", { ...posted, section: undefined }).lines).toEqual(["code", "time"]);
  });

  it("breaks a half of a conflict onto its words: code and section in 80 minutes, the room from 140, never the time", () => {
    expect(weekLines(80, "half", posted)).toEqual({ lines: ["code", "section"], codeWraps: true });
    expect(weekLines(110, "half", posted).lines).toEqual(["code", "section"]);
    expect(weekLines(140, "half", { ...posted, where: "MC 4061" }).lines).toEqual(["code", "section", "where"]);
    // Too short for the code's two lines: it prints on one.
    expect(weekLines(30, "half", posted)).toEqual({ lines: ["code"], codeWraps: false });
  });

  it("prints the code on two lines on a phone, Proposed when it fits, and nothing in the halves of a conflict", () => {
    expect(weekLines(50, "compact", posted)).toEqual({ lines: ["code"], codeWraps: true });
    expect(weekLines(80, "compact", { ...posted, proposed: "Proposed" }).lines).toEqual(["code", "proposed"]);
    expect(weekLines(50, "compact", { ...posted, proposed: "Proposed" }).lines).toEqual(["code"]);
    expect(weekLines(30, "compact", posted).codeWraps).toBe(false);
    expect(weekLines(80, "compactHalf", posted)).toEqual({ lines: [], codeWraps: false });
  });
});

describe("dayForm: the Day view's block", () => {
  it("prints three lines from 80 minutes, folds into two from 50, and the first line alone below that", () => {
    expect([30, 50, 60, 70, 80, 110].map(dayForm)).toEqual(["head", "folded", "folded", "folded", "full", "full"]);
  });
});

/** The declarations of the rule written exactly as `selector { … }` in schedule.css. */
function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css);
  if (match === null) throw new Error(`schedule.css has no rule "${selector}"`);
  const body = (match[1] ?? "").replace(/\/\*[^]*?\*\//g, "");
  return Object.fromEntries(
    body
      .split(";")
      .map((declaration) => declaration.split(":").map((part) => part.trim()))
      .filter((parts): parts is [string, string] => parts.length >= 2 && parts[0] !== "")
      .map(([name, ...value]) => [name, value.join(":")]),
  );
}

/** Top plus bottom of a padding shorthand, in pixels. */
function vertical(padding: string | undefined): number {
  const [top = "0", , bottom = top] = (padding ?? "").split(/\s+/).map((value) => value.replace("px", ""));
  return Number(top) + Number(bottom);
}

describe("BLOCK_PX matches schedule.css", () => {
  it("has the hour, the block's inset, its padding, its gap and its line heights", () => {
    expect(rule(".sc-cal")["--hour"]).toBe(`${BLOCK_PX.hour}px`);
    expect(rule(".sc-cal[data-compact]")["--hour"]).toBe(`${BLOCK_PX.compactHour}px`);
    const block = rule(".sc-blk");
    expect(block.top).toBe(`calc(var(--start) / 60 * var(--hour) + ${BLOCK_PX.inset / 2}px)`);
    expect(block.height).toBe(`calc(var(--dur) / 60 * var(--hour) - ${BLOCK_PX.inset}px)`);
    expect(block.gap).toBe("0");
    expect(block["grid-auto-rows"]).toBe("max-content");
    expect(vertical(block.padding)).toBe(BLOCK_PX.week.padding);
    expect(vertical(rule('.sc-blk[data-hatch="lr"]').padding)).toBe(BLOCK_PX.week.padding);
    expect(rule(".sc-blk span.sc-blk__code")["line-height"]).toBe(`${BLOCK_PX.week.code}px`);
    expect(rule(".sc-blk > span:not(.sc-pop)")["line-height"]).toBe(`${BLOCK_PX.week.line}px`);
    expect(vertical(rule(".sc-cal[data-compact] .sc-blk").padding)).toBe(BLOCK_PX.compact.padding);
    expect(rule(".sc-cal[data-compact] .sc-blk > span:not(.sc-pop)")["line-height"]).toBe(`${BLOCK_PX.compact.code}px`);
    const day = rule('.sc-cal[data-view="day"] .sc-blk');
    expect([vertical(day.padding), day.gap]).toEqual([BLOCK_PX.day.padding, `${BLOCK_PX.day.gap}px`]);
    expect(rule('.sc-cal[data-view="day"] .sc-blk > span:not(.sc-pop)')["line-height"]).toBe(`${BLOCK_PX.day.line}px`);
    const folded = rule('.sc-cal[data-view="day"] .sc-blk[data-short]');
    expect([folded.gap, Number.parseFloat(folded["padding-top"] ?? "") + Number.parseFloat(folded["padding-bottom"] ?? "")]).toEqual(["0", BLOCK_PX.day.foldedPadding]);
  });
});
