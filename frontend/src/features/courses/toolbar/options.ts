import { BREADTH_CATEGORIES, type BreadthCategory, type CourseSort, RATING_METRICS, type RatingMetric } from "@/api";
import type { ChoiceOption } from "@/components/common/Choices";
import { LEVELS, metricLabel, MINIMUM_RATINGS, minimumRatingLabel } from "../lib/searchParams";

/** The filter groups' written options (CO-06, DESIGN-SPEC i). Numbers travel as strings, as options do. */

export const ALL_BREADTHS = "all";

export const BREADTH_OPTIONS: readonly ChoiceOption<BreadthCategory | typeof ALL_BREADTHS>[] = [
  { value: ALL_BREADTHS, label: "All" },
  ...BREADTH_CATEGORIES.map((breadth) => ({ value: breadth, label: breadth })),
];

export const LEVEL_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: "0", label: "Any" },
  ...LEVELS.map((level) => ({ value: String(level), label: `${level}+` })),
];

export const RATING_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: "0", label: "Any" },
  ...MINIMUM_RATINGS.map((rating) => ({ value: String(rating), label: minimumRatingLabel(rating) })),
];

export const METRIC_OPTIONS: readonly ChoiceOption<RatingMetric>[] = RATING_METRICS.map((metric) => ({ value: metric, label: metricLabel(metric) }));

/** In the design's order, the most useful first (DESIGN-SPEC i, Courses). The default is Most reviewed (CO-01, lead ruling 2026-11-27). */
export const SORT_OPTIONS: readonly ChoiceOption<CourseSort>[] = [
  { value: "reviews", label: "Most reviewed" },
  { value: "rating", label: "Highest liked" },
  { value: "ease", label: "Easiest" },
  { value: "useful", label: "Most useful" },
  { value: "code", label: "Course code" },
  { value: "alpha", label: "A to Z" },
  { value: "alpha-desc", label: "Z to A" },
];
