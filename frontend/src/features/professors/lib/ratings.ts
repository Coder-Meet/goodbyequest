import { type RatingLevel, ratingLevel, toRating } from "@/domain/ratings";
import type { RatingReading } from "@/features/course-kit";

/** The figures a professor page draws as bars: UW Flow's three, and RateMyProfessors' overall rating. */
export type ProfessorRatingKind = "liked" | "clear" | "engaging" | "rmpRating";

export const PROFESSOR_RATING_LABELS: Readonly<Record<ProfessorRatingKind, string>> = {
  liked: "Liked",
  clear: "Clear",
  engaging: "Engaging",
  rmpRating: "Rating",
};

/** What each level means for each figure (DESIGN-SPEC f, Professor): a word, so no colour has to say it. */
const LEVEL_WORDS: Readonly<Record<ProfessorRatingKind, Readonly<Record<RatingLevel, string>>>> = {
  liked: { good: "Well liked", middling: "Mixed", poor: "Not well liked" },
  clear: { good: "Clear", middling: "Mostly clear", poor: "Hard to follow" },
  engaging: { good: "Engaging", middling: "Somewhat engaging", poor: "Not engaging" },
  rmpRating: { good: "Well rated", middling: "Mixed", poor: "Poorly rated" },
};

const LEVEL_SLOTS: Readonly<Record<RatingLevel, 1 | 2 | 3>> = { good: 3, middling: 2, poor: 1 };

/** A figure as printed, to one decimal. The printed number also decides the word, so "4.0" never reads as the middle. */
function printed(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * How a 0 to 5 figure reads, or null when nobody has given one (the backend sends 0 for that). The
 * shape is the course kit's, so its `RatingLevel` draws the slots and the word.
 */
export function readProfessorRating(kind: ProfessorRatingKind, value: number | null | undefined): RatingReading | null {
  const rating = toRating(value);
  if (rating === null) return null;
  const shown = printed(rating);
  const level = ratingLevel(shown) ?? "poor";
  return { value: rating, text: shown.toFixed(1), level, word: LEVEL_WORDS[kind][level], slots: LEVEL_SLOTS[level] };
}

interface DifficultyReading {
  /** On the 0 to 5 scale, where higher is harder. */
  value: number;
  text: string;
  word: string;
}

/**
 * RateMyProfessors' difficulty. Higher is harder, not better, so it gets words of its own and is
 * never drawn as a "more is better" bar (PR-06).
 */
export function readDifficulty(value: number | null | undefined): DifficultyReading | null {
  const rating = toRating(value);
  if (rating === null) return null;
  const shown = printed(rating);
  const word = shown >= 4 ? "On the hard side" : shown >= 3 ? "Manageable" : "On the easy side";
  return { value: rating, text: shown.toFixed(1), word };
}

/** "86%": the share who would take the professor again, rounded. Unknown (the API's -1) is already null. */
export function formatPercent(percent: number): string {
  return `${Math.round(percent)}%`;
}
