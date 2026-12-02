import { describe, expect, it } from "vitest";
import type { CourseSummary } from "@/domain/course";
import { coursesMentioned } from "./mentions";

const course = (id: string): CourseSummary => ({
  id,
  subject: id.split(" ")[0] ?? "",
  title: null,
  credits: null,
  breadth: null,
  ratings: { liked: null, easy: null, useful: null },
  reviewCount: 0,
});

describe("coursesMentioned (CH-13)", () => {
  it("keeps only the courses the text names, in the server’s order, each once", () => {
    const text = "CS 341 is harder than CS 350. Take CS 341 first.";
    expect(coursesMentioned(text, [course("CS 350"), course("MATH 135"), course("CS 341"), course("CS 350")]).map((found) => found.id)).toEqual([
      "CS 350",
      "CS 341",
    ]);
  });

  it("matches a code however it is spaced, but never part of a longer code", () => {
    expect(coursesMentioned("Try CS341 or CS 135.", [course("CS 341"), course("CS 135")])).toHaveLength(2);
    expect(coursesMentioned("CS 3410 and CS 341E and ECS 341", [course("CS 341")])).toEqual([]);
  });
});
