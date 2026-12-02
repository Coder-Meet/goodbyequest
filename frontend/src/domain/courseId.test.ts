import { describe, expect, it } from "vitest";
import { courseSubject, encodeCourseId } from "./courseId";

describe("course ids", () => {
  it("encodes an id as one path segment, exactly once", () => {
    expect(encodeCourseId("CS 135")).toBe("CS%20135");
    expect(encodeCourseId(" 100% ")).toBe("100%25");
    expect(encodeCourseId("CS 102W/X")).toBe("CS%20102W%2FX");
  });

  it("finds the subject", () => {
    expect(courseSubject("CS 341")).toBe("CS");
    expect(courseSubject("math 135")).toBe("MATH");
    expect(courseSubject("135")).toBe("135");
  });
});
