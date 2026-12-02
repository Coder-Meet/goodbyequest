export type RatingLevel = "good" | "middling" | "poor";

/**
 * An aggregate rating on the 0 to 5 scale, or null for "no rating". The backend sends 0 for
 * courses and professors nobody has rated, so 0 is not a score; this is the one place that says so.
 */
export function toRating(value: number | null | undefined): number | null {
  return value == null || !Number.isFinite(value) || value <= 0 ? null : value;
}

/** How a 0 to 5 rating reads: 4 and up is good, 3 and up is middling, below that is poor. */
export function ratingLevel(value: number | null | undefined): RatingLevel | null {
  const rating = toRating(value);
  if (rating === null) return null;
  if (rating >= 4) return "good";
  return rating >= 3 ? "middling" : "poor";
}

/** A percentage, or null. RateMyProfessors data uses -1 for "unknown". */
export function toPercent(value: number | null | undefined): number | null {
  return value == null || !Number.isFinite(value) || value < 0 ? null : value;
}
