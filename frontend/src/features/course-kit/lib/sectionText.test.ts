import { describe, expect, it } from "vitest";
import { normalizeSection, type RawSectionFields } from "@/domain/section";
import { earlierCs135, live, numericCs341 } from "../testing/sections";
import { compareSections, groupSections, sortSections } from "./order";
import { sectionCode, sectionName, sectionNumber, typeWord } from "./sectionText";

const raw = (classNumber: number, code: string | null): RawSectionFields & { id: number } => ({
  id: classNumber,
  course_id: "CS 499",
  section_code: code,
  professor: null,
  day_pattern: null,
  start_time: null,
  end_time: null,
  location: null,
  seats_current: 0,
  seats_capacity: 0,
});
const fromCode = (classNumber: number, code: string | null) => normalizeSection(classNumber, raw(classNumber, code));

describe("sectionCode (both section formats, BUG-20, CO-30)", () => {
  it("prints UW’s canonical code as it comes", () => {
    expect(live.cs341.map(sectionCode)).toEqual([
      "LEC 001",
      "LEC 002",
      "LEC 003",
      "LEC 004",
      "TST 201",
      "TUT 101",
      "TUT 102",
      "TUT 103",
      "TUT 104",
    ]);
  });

  it("pads the earlier 'LEC 1' form to UW’s three digits", () => {
    expect(earlierCs135.map(sectionCode)).toEqual(["LEC 001", "TST 201", "TUT 101", "TUT 102"]);
  });

  it("reads a number-only code as 'Sec 101' and invents no type", () => {
    const sections = numericCs341.slice(0, 2);
    expect(sections.map(sectionCode)).toEqual(["Sec 1", "Sec 101"]);
    expect(sections.map((section) => typeWord(section))).toEqual([null, null]);
  });

  it("names another component by its own letters, and a section with no code by its class", () => {
    expect(sectionCode(fromCode(1, "PRJ 1"))).toBe("PRJ 001");
    expect(typeWord(fromCode(1, "PRJ 1"))).toBe("PRJ");
    expect(sectionCode(fromCode(5607, null))).toBe("Class 5607");
  });

  it("names a section with its course for sentences", () => {
    expect(sectionName(live.bet210[0] ?? fromCode(0, null))).toBe("BET 210 LEC 081");
  });

  it("gives the type’s word, in the plural for a group", () => {
    const [lecture] = live.cs341;
    expect(lecture === undefined ? null : [typeWord(lecture), typeWord(lecture, 4)]).toEqual(["Lecture", "Lectures"]);
  });

  it("reads the number for ordering, and none from a code without one", () => {
    expect(sectionNumber(fromCode(1, "TUT 102"))).toBe(102);
    expect(sectionNumber(fromCode(1, null))).toBeNull();
  });
});

describe("section order", () => {
  it("sorts lectures, seminars, labs, tutorials and tests, each by number", () => {
    const mixed = [
      fromCode(1, "TST 201"),
      fromCode(2, "TUT 102"),
      fromCode(3, "LAB 021"),
      fromCode(4, "SEM 001"),
      fromCode(5, "LEC 002"),
      fromCode(6, "TUT 101"),
      fromCode(7, "LEC 001"),
      fromCode(8, "PRJ 001"),
    ];
    expect(sortSections(mixed).map(sectionCode)).toEqual([
      "LEC 001",
      "LEC 002",
      "SEM 001",
      "LAB 021",
      "TUT 101",
      "TUT 102",
      "TST 201",
      "PRJ 001",
    ]);
  });

  it("orders two sections with the same code by class number, so both keep a place (CO-37)", () => {
    const [first, second] = sortSections([fromCode(6355, "LEC 001"), fromCode(6073, "LEC 001")]);
    expect([first?.classNumber, second?.classNumber]).toEqual([6073, 6355]);
    expect(compareSections(fromCode(1, "LEC 001"), fromCode(1, "LEC 001"))).toBe(0);
  });

  it("groups by type with the plural word and the count", () => {
    expect(groupSections(live.cs341).map((group) => [group.word, group.sections.length])).toEqual([
      ["Lectures", 4],
      ["Tutorials", 4],
      ["Test", 1],
    ]);
  });

  it("puts every section of the number-only format in one group without a head", () => {
    const groups = groupSections(numericCs341);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.word).toBeNull();
    expect(groups[0]?.sections.map(sectionCode).slice(0, 4)).toEqual(["Sec 1", "Sec 2", "Sec 3", "Sec 4"]);
  });

  it("gives each component UW sends without a name here a group of its own", () => {
    const groups = groupSections([fromCode(1, "PRJ 001"), fromCode(2, "CLN 001"), fromCode(3, "PRJ 002")]);
    expect(groups.map((group) => [group.word, group.sections.length])).toEqual([
      ["PRJ", 2],
      ["CLN", 1],
    ]);
  });
});
