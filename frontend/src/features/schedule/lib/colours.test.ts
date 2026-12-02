import { describe, expect, it } from "vitest";
import { type Rgb, tokenRgb } from "@/styles/contrast";
import { COURSE_COLOUR_NAMES, themeTokens } from "@/styles/tokens";
import { assignCourseColours, colourName, coursesBySlot, COURSE_COLOURS } from "./colours";

/** CIE76 distance in Lab: about 2.3 is just noticeable; 10 and more reads as a different colour at a glance. */
function labDistance(a: Rgb, b: Rgb): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const lab = (rgb: Rgb) => {
    const [r, g, blue] = [linear(rgb.r), linear(rgb.g), linear(rgb.b)];
    const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * blue) / 0.95047);
    const fy = f(0.2126 * r + 0.7152 * g + 0.0722 * blue);
    const fz = f((0.0193 * r + 0.1192 * g + 0.9505 * blue) / 1.08883);
    return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
  };
  const x = lab(a);
  const y = lab(b);
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

describe("assignCourseColours (SC-38)", () => {
  it("gives courses seen for the first time the lowest free slots, in the order they were added", () => {
    const { slots, added } = assignCourseColours(["BET 210", "CS 341", "CS 479"], {});
    expect([...slots]).toEqual([
      ["BET 210", 1],
      ["CS 341", 2],
      ["CS 479", 3],
    ]);
    expect(added).toEqual({ "BET 210": 0, "CS 341": 1, "CS 479": 2 });
  });

  it("keeps a colour chosen before, on any schedule, and fills the gaps around it", () => {
    const { slots, added } = assignCourseColours(["BET 210", "CS 341", "CS 479"], { "CS 341": 0, "MATH 135": 2 });
    expect(slots.get("CS 341")).toBe(1);
    expect(slots.get("BET 210")).toBe(2);
    expect(slots.get("CS 479")).toBe(3); // MATH 135's slot is free on this schedule
    expect(added).toEqual({ "BET 210": 1, "CS 479": 2 });
  });

  it("shares the least used slot only past eight courses", () => {
    const courses = Array.from({ length: 10 }, (_, index) => `COURSE ${100 + index}`);
    const { slots } = assignCourseColours(courses, {});
    expect([...slots.values()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 1, 2]);
  });

  it("ignores a stored value that is not a slot", () => {
    const { slots, added } = assignCourseColours(["CS 341"], { "CS 341": 11 });
    expect(slots.get("CS 341")).toBe(1);
    expect(added).toEqual({ "CS 341": 0 });
  });
});

describe("the palette (SC-39, BUG-55)", () => {
  it("names the design system’s eight colours in slot order", () => {
    expect(COURSE_COLOURS.map((colour) => colour.name)).toEqual(COURSE_COLOUR_NAMES);
    expect(colourName(4)).toBe("Lemon");
  });

  it.each(["light", "dark"] as const)("keeps the eight fields visibly apart from each other and from the conflict colour, %s theme", (theme) => {
    const tokens = themeTokens(theme);
    const fields = COURSE_COLOURS.map(({ slot }) => tokenRgb(tokens, `c${slot}`));
    const conflict = tokenRgb(tokens, "conflict");
    fields.forEach((field, index) => {
      expect(labDistance(field, conflict)).toBeGreaterThan(25);
      fields.slice(index + 1).forEach((other) => expect(labDistance(field, other)).toBeGreaterThan(10));
    });
  });

  it("says which other courses wear each colour", () => {
    const slots = new Map([
      ["CS 341", 1],
      ["CS 479", 2],
      ["BET 210", 2],
    ] as const);
    expect(coursesBySlot(slots, "CS 479")).toEqual(
      new Map([
        [1, ["CS 341"]],
        [2, ["BET 210"]],
      ]),
    );
  });
});
