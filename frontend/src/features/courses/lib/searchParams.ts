import {
  BREADTH_CATEGORIES,
  type BreadthCategory,
  COURSE_SORTS,
  type CourseSearchParams,
  type CourseSort,
  DEFAULT_COURSE_SEARCH,
  RATING_METRICS,
  type RatingMetric,
} from "@/api";

/**
 * The explorer's search as it lives in the address (map 1.3, CO-19): `q`, `breadth`, `level`, `min`,
 * `metric`, `sort`, `offered`. Defaults are left out, so a plain visit is `/app/courses` and a copied
 * address reproduces the search. A value the explorer does not offer is read as the default.
 */

export const LEVELS = [100, 200, 300, 400] as const;
export const MINIMUM_RATINGS = [3, 3.5, 4, 4.5] as const;

const KEYS = ["q", "breadth", "level", "min", "metric", "sort", "offered"] as const;

function oneOf<T extends string | number>(options: readonly T[], value: string | number | null): T | undefined {
  return options.find((option) => option === value);
}

function readBreadth(value: string | null): BreadthCategory | null {
  const wanted = value?.trim().toLowerCase();
  return BREADTH_CATEGORIES.find((breadth) => breadth.toLowerCase() === wanted) ?? null;
}

function readNumber<T extends number>(options: readonly T[], value: string | null): T | 0 {
  return value === null || value.trim() === "" ? 0 : (oneOf(options, Number(value)) ?? 0);
}

export function readSearchParams(address: URLSearchParams): CourseSearchParams {
  const minRating = readNumber(MINIMUM_RATINGS, address.get("min"));
  return {
    q: address.get("q") ?? "",
    breadth: readBreadth(address.get("breadth")),
    minLevel: readNumber(LEVELS, address.get("level")),
    minRating,
    // The metric means nothing without a minimum (CO-09), so it is not kept apart from one.
    ratingMetric: minRating > 0 ? (oneOf<RatingMetric>(RATING_METRICS, address.get("metric")) ?? "liked") : DEFAULT_COURSE_SEARCH.ratingMetric,
    sortBy: oneOf<CourseSort>(COURSE_SORTS, address.get("sort")) ?? DEFAULT_COURSE_SEARCH.sortBy,
    offeredOnly: address.get("offered") === "1" || address.get("offered") === "true",
  };
}

/**
 * `address` with the explorer's own keys rewritten for `params`, in a fixed order after any other
 * key (the demo's `scenario`, for one), which is kept as it was. The text is kept exactly as typed:
 * trimming it here would take a space from under the cursor between two keystrokes.
 */
export function writeSearchParams(address: URLSearchParams, params: CourseSearchParams): URLSearchParams {
  const next = new URLSearchParams(address);
  for (const key of KEYS) next.delete(key);
  if (params.q.trim() !== "") next.set("q", params.q);
  if (params.breadth !== null) next.set("breadth", params.breadth);
  if (params.minLevel > 0) next.set("level", String(params.minLevel));
  if (params.minRating > 0) {
    next.set("min", String(params.minRating));
    if (params.ratingMetric !== DEFAULT_COURSE_SEARCH.ratingMetric) next.set("metric", params.ratingMetric);
  }
  if (params.sortBy !== DEFAULT_COURSE_SEARCH.sortBy) next.set("sort", params.sortBy);
  if (params.offeredOnly) next.set("offered", "1");
  return next;
}

/**
 * How many filters are on (CO-04, CO-05). The sort is not a filter (CO-07), and the rating metric
 * counts only while a minimum rating is set, so taking the minimum away takes the metric with it.
 */
export function activeFilterCount(params: CourseSearchParams): number {
  return [
    params.breadth !== null,
    params.minLevel > 0,
    params.minRating > 0,
    params.minRating > 0 && params.ratingMetric !== DEFAULT_COURSE_SEARCH.ratingMetric,
    params.offeredOnly,
  ].filter(Boolean).length;
}

/** Every filter and the sort back to their defaults; the search text stays (CO-10). */
export function withoutFilters(params: CourseSearchParams): CourseSearchParams {
  return { ...DEFAULT_COURSE_SEARCH, q: params.q };
}

export type FilterKey = "breadth" | "level" | "rating" | "offered";

/** One filter that is on, as the empty state names it. */
export interface ActiveFilter {
  key: FilterKey;
  /** For its "Remove" button: "Humanities", "300+", "4.0+", "“Offered this term”". */
  short: string;
  /** For the sentence: "Humanities", "level 300+", "a 4.0+ Easy rating", "offered in Winter 2027". */
  phrase: string;
}

/** "4.0+", "3.5+". */
export function minimumRatingLabel(value: number): string {
  return `${value.toFixed(1)}+`;
}

const METRIC_WORDS: Readonly<Record<RatingMetric, string>> = { liked: "Liked", easy: "Easy", useful: "Useful" };

/** The metric as an option and in a sentence: the column it applies to (CO-21: one name per rating). */
export function metricLabel(metric: RatingMetric): string {
  return METRIC_WORDS[metric];
}

export function activeFilters(params: CourseSearchParams, termLabel: string): ActiveFilter[] {
  const filters: ActiveFilter[] = [];
  if (params.breadth !== null) filters.push({ key: "breadth", short: params.breadth, phrase: params.breadth });
  if (params.minLevel > 0) filters.push({ key: "level", short: `${params.minLevel}+`, phrase: `level ${params.minLevel}+` });
  if (params.minRating > 0) {
    const rating = minimumRatingLabel(params.minRating);
    const metric = params.ratingMetric === DEFAULT_COURSE_SEARCH.ratingMetric ? "" : ` ${metricLabel(params.ratingMetric)}`;
    filters.push({ key: "rating", short: rating, phrase: `a ${rating}${metric} rating` });
  }
  if (params.offeredOnly) filters.push({ key: "offered", short: "“Offered this term”", phrase: `offered in ${termLabel}` });
  return filters;
}

/** The search with one filter taken off. Taking off the rating takes its metric with it. */
export function withoutFilter(params: CourseSearchParams, key: FilterKey): CourseSearchParams {
  switch (key) {
    case "breadth":
      return { ...params, breadth: null };
    case "level":
      return { ...params, minLevel: 0 };
    case "rating":
      return { ...params, minRating: 0, ratingMetric: DEFAULT_COURSE_SEARCH.ratingMetric };
    case "offered":
      return { ...params, offeredOnly: false };
  }
}

/** "a, b and c". */
function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

/**
 * Why the list is empty, in one sentence (DESIGN-SPEC i, Courses): "Nothing matches “cs 999” with
 * Humanities and a 4.0+ rating." Being offered narrows where it looks, so it is said last.
 */
export function noMatchSentence(params: CourseSearchParams, termLabel: string): string {
  const filters = activeFilters(params, termLabel);
  const offered = filters.find((filter) => filter.key === "offered");
  const others = filters.filter((filter) => filter.key !== "offered").map((filter) => filter.phrase);
  const among = offered === undefined ? "" : ` among courses ${offered.phrase}`;
  const text = params.q.trim();
  if (text !== "") return `Nothing matches “${text}”${others.length > 0 ? ` with ${listOf(others)}` : ""}${among}.`;
  if (others.length > 0) return `No course matches ${listOf(others)}${among}.`;
  if (offered !== undefined) return `No course is ${offered.phrase}.`;
  return "The catalogue has no courses.";
}
