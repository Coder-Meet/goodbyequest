import { describe, expect, it } from "vitest";
import { LONG_MESSAGES, LONG_NAMES } from "./fit";

describe("LONG_NAMES (ruling 12 B)", () => {
  it("are each as long as a schedule name may be (60, the name field’s limit): one with spaces, one with underscores, one unbroken", () => {
    expect(Object.values(LONG_NAMES).map((name) => name.length)).toEqual([60, 60, 60]);
    expect(LONG_NAMES.spaced).toMatch(/ /);
    expect(LONG_NAMES.underscored).toMatch(/^[^\s]+$/);
    expect(LONG_NAMES.underscored).toContain("_");
    expect(LONG_NAMES.unbroken).toMatch(/^[A-Za-z0-9]+$/);
  });
});

describe("LONG_MESSAGES (G-23)", () => {
  it("hold no space to break at: the 60-character word and a link with a query string wider than a 360px phone", () => {
    expect(LONG_MESSAGES.unbroken).toHaveLength(60);
    expect(Object.values(LONG_MESSAGES).every((message) => !/\s/.test(message))).toBe(true);
    expect(LONG_MESSAGES.link).toMatch(/^https:\/\/[^?]+\?\S+&\S+$/);
    expect(LONG_MESSAGES.link.length).toBeGreaterThan(60);
  });
});
