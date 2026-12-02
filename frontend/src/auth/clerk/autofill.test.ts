import { describe, expect, it } from "vitest";
import { localPartOf } from "./autofill";

describe("localPartOf", () => {
  it("takes what comes before the @, or the whole value without one", () => {
    expect(localPartOf("x2demo@uwaterloo.ca")).toBe("x2demo");
    expect(localPartOf("no-at-sign")).toBe("no-at-sign");
  });
});
