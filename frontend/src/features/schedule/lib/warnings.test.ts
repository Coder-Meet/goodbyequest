import { describe, expect, it } from "vitest";
import { section } from "../testing/sections";
import { duplicateTypes, fullSections } from "./warnings";

describe("duplicateTypes", () => {
  it("finds a course holding two lectures, in UW’s order", () => {
    const sections = [
      section(3, { course_id: "CS 341", section_code: "LEC 003" }),
      section(1, { course_id: "CS 341", section_code: "LEC 001" }),
      section(101, { course_id: "CS 341", section_code: "TUT 101" }),
    ];
    expect(duplicateTypes(sections)).toEqual([{ courseId: "CS 341", type: "LEC", sections: [sections[1], sections[0]] }]);
  });

  it("leaves tests alone, which come in series, and sections with no type", () => {
    expect(duplicateTypes([section(1, { section_code: "TST 201" }), section(2, { section_code: "TST 202" })])).toEqual([]);
    expect(duplicateTypes([section(1, { section_code: "1" }), section(2, { section_code: "2" })])).toEqual([]);
  });
});

describe("fullSections", () => {
  it("picks the full sections, over-enrolled ones included, and leaves unknown seats out", () => {
    const full = section(1, { seats_current: 68, seats_capacity: 68 });
    const over = section(2, { seats_current: 127, seats_capacity: 125 });
    const unknown = section(3, { seats_current: 0, seats_capacity: 0 });
    const open = section(4, { seats_current: 10, seats_capacity: 100 });
    expect(fullSections([open, unknown, over, full]).map((entry) => entry.classNumber)).toEqual([1, 2]);
  });
});
