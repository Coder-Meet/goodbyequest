import { addDays, type LocalDate } from "./dates";

export type TermSeason = "Winter" | "Spring" | "Fall";

export interface TermDetails {
  code: string;
  season: TermSeason;
  year: number;
  /** "Winter 2027": the name to show when the terms list has none for this code. */
  label: string;
  /**
   * Roughly when lectures run. The API has no term dates, so these are worked out from the
   * usual UW calendar; use them only for a section that carries no dates of its own.
   */
  start: LocalDate;
  end: LocalDate;
}

const SEASON_BY_DIGIT: Readonly<Record<string, TermSeason>> = { "1": "Winter", "5": "Spring", "9": "Fall" };
const MONDAY = 1;
const LECTURE_WEEKS = 13;

function firstMondayOnOrAfter(year: number, month: number, day: number): LocalDate {
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return addDays({ year, month, day }, (MONDAY - weekday + 7) % 7);
}

/**
 * Winter lectures start on the first Monday on or after January 4, spring on the first Monday of
 * May, and fall on the Wednesday after Labour Day. Winter 2026 (January 5) matches the dates the
 * API returned for that term.
 */
function lecturesStart(season: TermSeason, year: number): LocalDate {
  switch (season) {
    case "Winter":
      return firstMondayOnOrAfter(year, 1, 4);
    case "Spring":
      return firstMondayOnOrAfter(year, 5, 1);
    case "Fall":
      return addDays(firstMondayOnOrAfter(year, 9, 1), 2);
  }
}

/**
 * Reads a UW term code. The format is `1YYT`: the first three digits are the year minus 1900 and
 * the last is the season (1 winter, 5 spring, 9 fall), so "1271" is Winter 2027. Null for
 * anything else.
 */
export function termFromCode(code: string): TermDetails | null {
  const match = /^(\d{3})([159])$/.exec(code.trim());
  const season = match === null ? undefined : SEASON_BY_DIGIT[match[2] ?? ""];
  if (match === null || season === undefined) return null;

  const year = 1900 + Number(match[1]);
  const start = lecturesStart(season, year);
  return {
    code: code.trim(),
    season,
    year,
    label: `${season} ${year}`,
    start,
    end: addDays(start, LECTURE_WEEKS * 7),
  };
}

const UNKNOWN_TERM_LABEL = "Unknown term";

/**
 * The name to show for a term code: the server's label when the code is in the terms list,
 * otherwise the name worked out from the code. A raw code never reaches the screen.
 */
export function termLabel(
  code: string | null | undefined,
  terms: readonly { code: string; label: string }[],
): string {
  if (code == null) return UNKNOWN_TERM_LABEL;
  return terms.find((term) => term.code === code)?.label ?? termFromCode(code)?.label ?? UNKNOWN_TERM_LABEL;
}
