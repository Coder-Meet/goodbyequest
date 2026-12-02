/** A day of the week, numbered as `Date.getDay()` does: 0 is Sunday, 6 is Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Every spelling the data uses. Thursday arrives as `Th` from the backend and as `R` straight
 * from the UW API; Saturday as `S` or `Sa`; Sunday as `Su` or `U`.
 */
const DAY_BY_TOKEN: Readonly<Record<string, Weekday>> = {
  M: 1,
  T: 2,
  W: 3,
  Th: 4,
  TH: 4,
  R: 4,
  F: 5,
  S: 6,
  Sa: 6,
  SA: 6,
  Su: 0,
  U: 0,
};

// Two-letter tokens come first, so "Th" is Thursday and not Tuesday plus something unknown.
// Sticky, so a match must start exactly where the previous one ended.
const DAY_TOKEN = /Th|TH|Sa|SA|Su|[MTWRFSU]/y;

/**
 * The meeting days in a pattern such as "MWF", "TTh" or "TR", in week order starting on Sunday.
 * A pattern that is not made of day tokens from start to end ("TBA", for example) gives no
 * days at all: a partly understood pattern would draw a class on the wrong day.
 */
export function parseDayPattern(pattern: string | null | undefined): Weekday[] {
  const text = pattern?.replace(/[\s,]/g, "") ?? "";
  const days = new Set<Weekday>();

  let position = 0;
  while (position < text.length) {
    DAY_TOKEN.lastIndex = position;
    const token = DAY_TOKEN.exec(text)?.[0];
    const day = token === undefined ? undefined : DAY_BY_TOKEN[token];
    if (token === undefined || day === undefined) return [];
    days.add(day);
    position += token.length;
  }
  return [...days].sort((a, b) => a - b);
}

const TOKEN_BY_DAY: Readonly<Record<Weekday, string>> = { 0: "Su", 1: "M", 2: "T", 3: "W", 4: "Th", 5: "F", 6: "S" };
/** Monday first and Sunday last, the order the backend writes patterns in. */
const PATTERN_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

/** The backend's spelling of a set of days ("MWF", "TTh"), or null for no days. */
export function formatDayPattern(days: readonly Weekday[]): string | null {
  const pattern = PATTERN_ORDER.filter((day) => days.includes(day))
    .map((day) => TOKEN_BY_DAY[day])
    .join("");
  return pattern === "" ? null : pattern;
}
