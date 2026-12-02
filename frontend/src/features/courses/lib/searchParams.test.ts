import { describe, expect, it } from "vitest";
import { type CourseSearchParams, DEFAULT_COURSE_SEARCH } from "@/api";
import {
  activeFilterCount,
  activeFilters,
  noMatchSentence,
  readSearchParams,
  withoutFilter,
  withoutFilters,
  writeSearchParams,
} from "./searchParams";

const read = (query: string) => readSearchParams(new URLSearchParams(query));
const write = (params: CourseSearchParams, start = "") => writeSearchParams(new URLSearchParams(start), params).toString();
const search = (change: Partial<CourseSearchParams>): CourseSearchParams => ({ ...DEFAULT_COURSE_SEARCH, ...change });

describe("the search in the address (CO-19, map 1.3)", () => {
  it("reads a plain address as the default search: most reviewed first, no filters (CO-01)", () => {
    expect(read("")).toEqual(DEFAULT_COURSE_SEARCH);
  });

  it("reads every key the explorer writes", () => {
    expect(read("q=algo&breadth=Pure+Science&level=300&min=4&metric=easy&sort=reviews&offered=1")).toEqual({
      q: "algo",
      breadth: "Pure Science",
      minLevel: 300,
      minRating: 4,
      ratingMetric: "easy",
      sortBy: "reviews",
      offeredOnly: true,
    });
  });

  it("reads a value the explorer does not offer as the default, never as a filter", () => {
    expect(read("breadth=Astrology&level=250&min=2&metric=funny&sort=random&offered=yes")).toEqual(DEFAULT_COURSE_SEARCH);
    expect(read("level=&min=").minLevel).toBe(0);
  });

  it("reads the breadth whatever its case, and offered written as true", () => {
    expect(read("breadth=humanities&offered=true")).toMatchObject({ breadth: "Humanities", offeredOnly: true });
  });

  it("drops the rating metric that has no minimum to apply to (CO-09)", () => {
    expect(read("metric=useful").ratingMetric).toBe("liked");
    expect(write(search({ ratingMetric: "useful" }))).toBe("");
  });

  it("leaves every default out, so a plain search is a plain address", () => {
    expect(write(DEFAULT_COURSE_SEARCH)).toBe("");
    expect(write(search({ q: "   " }))).toBe("");
  });

  it("writes the keys in a fixed order after any other key, which it keeps", () => {
    const written = write(
      { q: "cs 135", breadth: "Social Science", minLevel: 200, minRating: 3.5, ratingMetric: "useful", sortBy: "code", offeredOnly: true },
      "scenario=sparse&sort=alpha&q=old",
    );
    expect(written).toBe("scenario=sparse&q=cs+135&breadth=Social+Science&level=200&min=3.5&metric=useful&sort=code&offered=1");
  });

  it("keeps the text exactly as typed, spaces and all, so the box never jumps under the cursor", () => {
    expect(write(search({ q: "cs " }))).toBe("q=cs+");
    expect(read("q=cs+").q).toBe("cs ");
  });

  it("reads back what it writes", () => {
    const params: CourseSearchParams = { q: "neural", breadth: "Applied Science", minLevel: 400, minRating: 4.5, ratingMetric: "easy", sortBy: "alpha-desc", offeredOnly: true };
    expect(readSearchParams(writeSearchParams(new URLSearchParams(), params))).toEqual(params);
  });
});

describe("the filter count (CO-04, CO-05, CO-07, BUG-62)", () => {
  it("counts each filter that is on, and not the sort or the text", () => {
    expect(activeFilterCount(search({ q: "cs", sortBy: "reviews" }))).toBe(0);
    expect(activeFilterCount(search({ breadth: "Humanities", minLevel: 100, offeredOnly: true }))).toBe(3);
  });

  it("counts the rating metric only while a minimum rating is set: 4.0+, then Easy, then Any is back to 0", () => {
    const fourPlus = search({ minRating: 4 });
    expect(activeFilterCount(fourPlus)).toBe(1);
    const easiest = { ...fourPlus, ratingMetric: "easy" as const };
    expect(activeFilterCount(easiest)).toBe(2);
    expect(activeFilterCount({ ...easiest, minRating: 0 })).toBe(0);
  });
});

describe("taking filters off (CO-10)", () => {
  it("clears every filter and the sort, and keeps the text", () => {
    const busy: CourseSearchParams = { q: "algo", breadth: "Pure Science", minLevel: 300, minRating: 4, ratingMetric: "easy", sortBy: "reviews", offeredOnly: true };
    expect(withoutFilters(busy)).toEqual({ ...DEFAULT_COURSE_SEARCH, q: "algo" });
  });

  it("takes one filter off at a time, and the rating’s metric with the rating", () => {
    const busy: CourseSearchParams = { q: "", breadth: "Pure Science", minLevel: 300, minRating: 4, ratingMetric: "easy", sortBy: "code", offeredOnly: true };
    expect(withoutFilter(busy, "breadth").breadth).toBeNull();
    expect(withoutFilter(busy, "level").minLevel).toBe(0);
    expect(withoutFilter(busy, "rating")).toMatchObject({ minRating: 0, ratingMetric: "liked", sortBy: "code" });
    expect(withoutFilter(busy, "offered").offeredOnly).toBe(false);
  });
});

describe("why nothing was found (CO-16)", () => {
  it("names the text and the filters, as the design does", () => {
    const params = search({ q: "cs 999", breadth: "Humanities", minRating: 4 });
    expect(noMatchSentence(params, "Winter 2027")).toBe("Nothing matches “cs 999” with Humanities and a 4.0+ rating.");
    expect(activeFilters(params, "Winter 2027").map((filter) => `Remove ${filter.short}`)).toEqual(["Remove Humanities", "Remove 4.0+"]);
  });

  it("names the metric, the level and the term in words", () => {
    const params = search({ q: "  stats ", minLevel: 300, minRating: 3.5, ratingMetric: "useful", offeredOnly: true });
    expect(noMatchSentence(params, "Winter 2027")).toBe("Nothing matches “stats” with level 300+ and a 3.5+ Useful rating among courses offered in Winter 2027.");
    expect(activeFilters(params, "Winter 2027").map((filter) => filter.short)).toEqual(["300+", "3.5+", "“Offered this term”"]);
  });

  it("reads well without text, and with nothing at all", () => {
    expect(noMatchSentence(search({ breadth: "Humanities", minLevel: 400, minRating: 4.5 }), "Winter 2027")).toBe(
      "No course matches Humanities, level 400+ and a 4.5+ rating.",
    );
    expect(noMatchSentence(search({ offeredOnly: true }), "Spring 2027")).toBe("No course is offered in Spring 2027.");
    expect(noMatchSentence(DEFAULT_COURSE_SEARCH, "Winter 2027")).toBe("The catalogue has no courses.");
  });
});
