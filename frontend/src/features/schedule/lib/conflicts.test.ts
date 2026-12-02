import { describe, expect, it } from "vitest";
import { planConflicts } from "@/features/course-kit";
import { fixtureSchedule, fixtureSections, section } from "../testing/sections";
import { parseServerConflict, serverOnlyConflicts } from "./conflicts";

describe("parseServerConflict (SC-42)", () => {
  it("reads the courses and turns the server’s letters into days", () => {
    expect(parseServerConflict("CS 135 (LEC) conflicts with MATH 137 (LEC) on F,M,W")).toEqual({ courses: ["CS 135", "MATH 137"], days: [1, 3, 5] });
    expect(parseServerConflict("CS 479 (3) conflicts with MATH 135 (101) on M")).toEqual({ courses: ["CS 479", "MATH 135"], days: [1] });
  });

  it("reads Thursday back from the letters the server split it into, so it is never 'T,h'", () => {
    expect(parseServerConflict("CS 341 (LEC) conflicts with STAT 231 (TUT) on T,h")?.days).toEqual([2, 4]);
  });

  it("reads a conflict between courses with no section code", () => {
    expect(parseServerConflict("PSYCH 101 conflicts with AFM 101 on W")).toEqual({ courses: ["PSYCH 101", "AFM 101"], days: [3] });
  });

  it("gives null for any other sentence", () => {
    expect(parseServerConflict("Something else entirely")).toBeNull();
  });
});

describe("serverOnlyConflicts (BE-05)", () => {
  const found = planConflicts(fixtureSections);

  it("drops what the page already found from the real times", () => {
    // The fixture's server text names one conflict; the real times hold that one and a Tuesday-Thursday
    // clash the server missed (TR read as letters), which the page finds and shows on its own.
    expect(found.map((conflict) => [conflict.a.courseId, conflict.b.courseId])).toEqual([
      ["CS 135", "MATH 137"],
      ["CS 135", "ECE 105"],
    ]);
    expect(serverOnlyConflicts(fixtureSchedule.conflicts, found)).toEqual([]);
  });

  it("keeps a conflict the server reports that the real times do not have, once", () => {
    const tuesday = section(1, { course_id: "CS 341", day_pattern: "T", start_time: "10:00", end_time: "11:20" });
    const thursday = section(2, { course_id: "STAT 231", day_pattern: "Th", start_time: "10:00", end_time: "11:20" });
    const text = "CS 341 (LEC) conflicts with STAT 231 (LEC) on T";
    expect(serverOnlyConflicts([text, text], planConflicts([tuesday, thursday]))).toEqual([{ kind: "read", courses: ["CS 341", "STAT 231"], days: [2] }]);
  });

  it("keeps a sentence it cannot read as it is", () => {
    expect(serverOnlyConflicts(["Two of your classes overlap."], [])).toEqual([{ kind: "unread", text: "Two of your classes overlap." }]);
  });
});
