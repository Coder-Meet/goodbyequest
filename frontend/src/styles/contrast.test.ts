import { describe, expect, it } from "vitest";
import { contrastRatio, contrastReport, reportMarkdown } from "./contrast";
import { themeTokens } from "./tokens";

const rows = contrastReport();

describe("contrast of the tokens (G-25, WCAG 2.2 AA)", () => {
  it("passes AA for every text and control pair in both themes", () => {
    const failing = rows.filter((row) => !row.passes).map((row) => `${row.theme}: ${row.label} ${row.ratio} < ${row.minimum}`);
    expect(failing).toEqual([]);
    expect(rows.filter((row) => row.theme === "dark")).toHaveLength(rows.length / 2);
  });

  it("measures the way the design’s own report does", () => {
    const ink = rows.find((row) => row.theme === "light" && row.label === "text on page");
    expect(ink).toMatchObject({ fg: "#141412", bg: "#F6F4EF", ratio: 16.78 });
    const subtleOnHover = rows.find((row) => row.theme === "light" && row.label === "labels and column heads (subtle) on hover ground");
    expect(subtleOnHover?.ratio).toBeCloseTo(4.64, 1);
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBe(21);
  });

  it("composites the translucent tag plate over its ground before measuring", () => {
    const plate = rows.find((row) => row.theme === "light" && row.label.startsWith("section tag text on its plate over the card"));
    expect(plate?.bg).toBe("#ECECEC");
  });

  it("follows var() references, so an unfilled block’s outline is the deep by day and the field at night", () => {
    const line = (theme: "light" | "dark") => rows.find((row) => row.theme === theme && row.label.startsWith("c1 Sky: unfilled"));
    expect(line("light")?.fg).toBe("#123951");
    expect(line("dark")?.fg).not.toBe("#123951");
  });

  it("would fail a token that drops below AA", () => {
    const tooFaint = new Map(themeTokens("light"));
    tooFaint.set("subtle", "41.5 6.5% 62%");
    const report = contrastReport({ light: tooFaint, dark: themeTokens("dark") });
    expect(report.some((row) => row.theme === "light" && row.label.startsWith("labels") && !row.passes)).toBe(true);
  });

  it("holds text to 4.5:1 and marks to 3:1, so a colour between the two fails as text and passes as a mark", () => {
    const between = new Map(themeTokens("light"));
    between.set("subtle", "41.5 6.5% 50%");
    const report = contrastReport({ light: between, dark: themeTokens("dark") });
    const asText = report.find((row) => row.theme === "light" && row.label === "labels and column heads (subtle) on page");
    const asMark = report.find((row) => row.theme === "light" && row.label === "legend swatch (subtle) on the page");
    expect(asText?.ratio).toBeGreaterThan(3);
    expect(asText?.ratio).toBeLessThan(4.5);
    expect(asMark?.ratio).toBe(asText?.ratio);
    expect(asText).toMatchObject({ kind: "text", minimum: 4.5, passes: false });
    expect(asMark).toMatchObject({ kind: "graphic", minimum: 3, passes: true });
  });

  it("is written to CONTRAST.md from the same rows", async () => {
    await expect(reportMarkdown(rows)).toMatchFileSnapshot("./CONTRAST.md");
  });
});
