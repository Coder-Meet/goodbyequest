import { type RatingLevel, ratingLevel, toRating } from "@/domain/ratings";

/** The three UW Flow course ratings, named the same everywhere (CO-21, CD-07). */
export type RatingKind = "liked" | "easy" | "useful";

export const RATING_KINDS: readonly RatingKind[] = ["liked", "easy", "useful"];

export const RATING_LABELS: Readonly<Record<RatingKind, string>> = { liked: "Liked", easy: "Easy", useful: "Useful" };

/**
 * What each level means for each rating (DESIGN-SPEC, course page ratings): ink and a word, never a
 * colour, so seats stay the one traffic-light scale.
 */
const LEVEL_WORDS: Readonly<Record<RatingKind, Readonly<Record<RatingLevel, string>>>> = {
  liked: { good: "Well liked", middling: "Mixed", poor: "Not well liked" },
  easy: { good: "Easy", middling: "Manageable", poor: "On the hard side" },
  useful: { good: "Very useful", middling: "Useful", poor: "Less useful" },
};

/** Filled slots out of three: the level drawn as the sheet's slot glyph. */
const LEVEL_SLOTS: Readonly<Record<RatingLevel, 1 | 2 | 3>> = { good: 3, middling: 2, poor: 1 };

export interface RatingReading {
  /** The rating on the 0 to 5 scale. */
  value: number;
  /** One decimal: "4.3". */
  text: string;
  level: RatingLevel;
  word: string;
  slots: 1 | 2 | 3;
}

/**
 * How a rating reads, or null when nobody has rated it (the backend sends 0 for that). The level is
 * taken from the number as printed, so "4.0" never reads as the middle level.
 */
export function readRating(kind: RatingKind, value: number | null | undefined): RatingReading | null {
  const rating = toRating(value);
  if (rating === null) return null;
  const shown = Math.round(rating * 10) / 10;
  const level = ratingLevel(shown) ?? "poor";
  return { value: rating, text: shown.toFixed(1), level, word: LEVEL_WORDS[kind][level], slots: LEVEL_SLOTS[level] };
}

/** The sentence a rating stands for: "Liked 3.9 of 5 · Mixed", or "Liked · No ratings yet". */
export function ratingSentence(kind: RatingKind, reading: RatingReading | null): string {
  return reading === null ? `${RATING_LABELS[kind]} · No ratings yet` : `${RATING_LABELS[kind]} ${reading.text} of 5 · ${reading.word}`;
}
