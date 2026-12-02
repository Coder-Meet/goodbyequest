import { describe, expect, it } from "vitest";
import type { NavigationRegion } from "./navigationLayout";
import { scrimProps } from "./overlay";

describe("the scrim (DESIGN-SPEC f, `.tour-scrim`)", () => {
  it("is a clear box over the rail or tab bar whose shadow dims the rest, so the navigation stays undimmed", () => {
    const rail: NavigationRegion = { placement: "side", box: { top: 0, left: 0, width: 240, height: 900 } };
    const { className, style } = scrimProps(rail);
    expect(style).toEqual({ top: 0, left: 0, width: 240, height: 900, boxShadow: "0 0 0 200vmax var(--scrim)" });
    expect(className.split(" ")).not.toContain("inset-0");
    expect(className).not.toMatch(/\bbg-/);
  });

  it("dims the whole screen when no navigation is drawn", () => {
    const { className, style } = scrimProps(null);
    expect(style).toBeUndefined();
    expect(className.split(" ")).toEqual(expect.arrayContaining(["fixed", "inset-0", "bg-[var(--scrim)]"]));
  });
});
