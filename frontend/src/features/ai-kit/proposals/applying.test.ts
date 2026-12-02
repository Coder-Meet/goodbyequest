import { describe, expect, it } from "vitest";
import { ApiError } from "@/api";
import { type ApplyProblem, startApplying, takeApplyProblem } from "./applying";

describe("applying (PC-12)", () => {
  it("runs one apply per card at a time, so a second click before a re-render sends nothing", () => {
    const first = startApplying("chat:1");
    expect(first).not.toBeNull();
    expect(startApplying("chat:1")).toBeNull();
    const other = startApplying("chat:2");
    expect(other).not.toBeNull();
    first?.(null);
    other?.(null);
    const again = startApplying("chat:1");
    expect(again).not.toBeNull();
    again?.(null);
  });

  it("keeps what an apply said until a card takes it, once", () => {
    const problem: ApplyProblem = { kind: "request", error: new ApiError({ kind: "server", status: 500 }), scheduleName: "Plan A" };
    startApplying("chat:3")?.(problem);
    expect(takeApplyProblem("chat:3")).toBe(problem);
    expect(takeApplyProblem("chat:3")).toBeNull();
  });
});
