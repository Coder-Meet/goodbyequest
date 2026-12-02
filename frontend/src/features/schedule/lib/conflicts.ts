import type { Weekday } from "@/domain/dayPattern";
import type { PlanConflict } from "@/features/course-kit";
import { WEEK_ORDER } from "./calendar";

/**
 * A conflict as the server words it: "CS 479 (LEC) conflicts with MATH 135 (TUT) on M", or with
 * a bare section number in the brackets for older rows. The server compares the letters of the
 * two day patterns (backend BE-05), so Thursday arrives split as "T,h"; the days here are its
 * letters read back into days, for wording only.
 */
export interface ServerConflict {
  courses: [string, string];
  days: Weekday[];
}

const SERVER_CONFLICT = /^(.+?)(?:\s*\(([^)]*)\))?\s+conflicts with\s+(.+?)(?:\s*\(([^)]*)\))?\s+on\s+(.+)$/;
const LETTER_DAYS: Readonly<Record<string, Weekday>> = { M: 1, T: 2, W: 3, F: 5, S: 6, U: 0 };

function serverDays(letters: string): Weekday[] {
  const tokens = letters.split(",").map((token) => token.trim());
  const days = new Set<Weekday>();
  for (const token of tokens) {
    // "h" is what is left of "Th" once the server has split it into letters.
    const day = token.toLowerCase() === "h" || token === "Th" || token === "R" ? 4 : LETTER_DAYS[token];
    if (day !== undefined) days.add(day);
  }
  return WEEK_ORDER.filter((day) => days.has(day));
}

/** Null for a sentence that is not in the server's conflict form. */
export function parseServerConflict(text: string): ServerConflict | null {
  const match = SERVER_CONFLICT.exec(text.trim());
  if (match === null) return null;
  const [, first = "", , second = "", , letters = ""] = match;
  return { courses: [first.trim(), second.trim()], days: serverDays(letters) };
}

const samePair = (a: readonly [string, string], b: readonly [string, string]) =>
  (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);

/** A conflict only the server reports: read into its courses and days, or a sentence the page cannot read, kept as it is. */
export type ReportedConflict = ({ kind: "read" } & ServerConflict) | { kind: "unread"; text: string };

/**
 * The server's conflicts that the page's own date-aware check did not find (map 4.5, BE-05): the
 * server compares letters, so a Tuesday class "conflicts" with a Thursday one. They are shown as
 * reported by the server, never drawn on the grid.
 */
export function serverOnlyConflicts(serverTexts: readonly string[], found: readonly PlanConflict[]): ReportedConflict[] {
  const pairs = found.map((conflict) => [conflict.a.courseId, conflict.b.courseId] as const);
  const seen = new Set<string>();
  const extra: ReportedConflict[] = [];
  for (const text of serverTexts) {
    const parsed = parseServerConflict(text);
    const key = parsed === null ? text : [...parsed.courses].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    if (parsed === null) extra.push({ kind: "unread", text });
    else if (!pairs.some((pair) => samePair(pair, parsed.courses))) extra.push({ kind: "read", ...parsed });
  }
  return extra;
}
