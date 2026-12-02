import type { UIMatch } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { formatDocumentTitle, titleFromMatches, titleHandle } from "./titles";

function match(handle: unknown, params: Record<string, string> = {}): UIMatch {
  return { id: "x", pathname: "/", params, data: undefined, handle };
}

describe("formatDocumentTitle (G-04)", () => {
  it("adds the product name to a page title", () => {
    expect(formatDocumentTitle("Courses")).toBe("Courses · GoodbyeQuest");
  });

  it("gives the site’s full title when there is no page title, the same as index.html", () => {
    expect(formatDocumentTitle(null)).toBe("GoodbyeQuest · Plan your whole term in one place");
  });
});

describe("titleFromMatches (G-04)", () => {
  it("takes the deepest match that has a title", () => {
    expect(titleFromMatches([match(undefined), match(titleHandle("Shell")), match(titleHandle("Courses")), match(undefined)])).toBe(
      "Courses",
    );
  });

  it("uses the named route parameter when it has a value", () => {
    expect(titleFromMatches([match(titleHandle("Course", "courseId"), { courseId: "CS 135" })])).toBe("CS 135");
  });

  it("falls back to the title when the parameter is missing or blank", () => {
    expect(titleFromMatches([match(titleHandle("Course", "courseId"))])).toBe("Course");
    expect(titleFromMatches([match(titleHandle("Course", "courseId"), { courseId: "  " })])).toBe("Course");
  });

  it("ignores handles of any other shape", () => {
    expect(titleFromMatches([match("Courses"), match({ title: 42 }), match(null), match({ name: "x" })])).toBeNull();
  });

  it("is null when no route has a title", () => {
    expect(titleFromMatches([])).toBeNull();
  });
});
