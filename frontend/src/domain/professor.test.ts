import { describe, expect, it } from "vitest";
import { professorDetailResponseSchema } from "@/api/schemas/professors";
import sparkes from "@/demo/fixtures/public/professor-2209-doug-sparkes.json";
import unknown from "@/demo/fixtures/public/professor-11983-unknown.json";
import { normalizeProfessor, parseProfessorId } from "./professor";

describe("normalizeProfessor", () => {
  it("reads RMP figures, the department and the courses taught", () => {
    const professor = normalizeProfessor(professorDetailResponseSchema.parse(sparkes));
    expect(professor).toMatchObject({
      name: "Doug Sparkes",
      isPlaceholder: false,
      rmp: { rating: 4, wouldTakeAgainPercent: 64.3 },
      department: "Mathematics",
      courses: [{ id: "BET 210", title: "Business Technology and Infrastructure" }, expect.anything()],
    });
  });

  it("flags the 'Unknown' row, which is not a person (CD-20)", () => {
    const professor = normalizeProfessor(professorDetailResponseSchema.parse(unknown));
    expect(professor).toMatchObject({ name: "Unknown", isPlaceholder: true, rmp: { rating: null, wouldTakeAgainPercent: null } });
    expect(professor.reviews).toHaveLength(50);
    expect(professor.reviews[0]).toMatchObject({ courseId: "CS 246", liked: true, clear: null, professorComment: null });
  });
});

describe("parseProfessorId (PR-02)", () => {
  it.each([
    ["7243", 7243],
    ["abc", null],
    ["12abc", null],
    ["-3", null],
    ["0", null],
    ["1.5", null],
    ["", null],
    [undefined, null],
    ["99999999999999999999", null],
  ])("reads %j as %j", (param, id) => {
    expect(parseProfessorId(param)).toBe(id);
  });
});
