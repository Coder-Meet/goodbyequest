import { describe, expect, it } from "vitest";
import { durationMs, motionDuration } from "./motion";

describe("motionDuration (G-24)", () => {
  it("gives the token’s milliseconds, or zero under reduced motion", () => {
    expect(motionDuration("panel", false)).toBe(320);
    expect(motionDuration("panel", true)).toBe(0);
  });

  it("keeps the app’s motion at or under 320ms", () => {
    expect(Math.max(durationMs.fast, durationMs.base, durationMs.panel)).toBeLessThanOrEqual(320);
  });
});
