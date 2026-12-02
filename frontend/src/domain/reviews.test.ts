import { describe, expect, it } from "vitest";
import { courseDetailResponseSchema } from "@/api/schemas/courses";
import cs341Detail from "@/demo/fixtures/public/course-cs-341-detail.json";
import { toLiked, toReviewScore } from "./reviews";

describe("review scales (CD-22, PR-09, BUG-39)", () => {
  it("keeps 0 to 4 scores with their scale, and nothing else", () => {
    expect(toReviewScore(0)).toEqual({ value: 0, outOf: 4 });
    expect(toReviewScore(4)).toEqual({ value: 4, outOf: 4 });
    expect(toReviewScore(5)).toBeNull();
    expect(toReviewScore(2.5)).toBeNull();
    expect(toReviewScore(-1)).toBeNull();
    expect(toReviewScore(null)).toBeNull();
  });

  it("turns the 0 or 1 flag into liked, disliked or unknown", () => {
    expect(toLiked(1)).toBe(true);
    expect(toLiked(0)).toBe(false);
    expect(toLiked(null)).toBeNull();
    expect(toLiked(2)).toBeNull();
  });

  it("finds every captured review score on the 0 to 4 scale", () => {
    const { reviews } = courseDetailResponseSchema.parse(cs341Detail);
    const scores = reviews.flatMap((review) => [review.course_easy, review.course_useful, review.prof_clear, review.prof_engaging]);
    for (const score of scores) {
      if (score !== null) expect(toReviewScore(score)).not.toBeNull();
    }
  });
});
