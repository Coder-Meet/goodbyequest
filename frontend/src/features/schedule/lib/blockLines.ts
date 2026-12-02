/**
 * What a calendar block prints, chosen by the height the block really has. A block is its minutes
 * on the hour scale, and every line has a fixed height in schedule.css, so the lines that fit are
 * known before anything is drawn: a line prints whole or not at all, never squeezed or cut, and
 * the course code always prints. What a block leaves out is in its hover card and in the details a
 * click opens.
 */

/** The block's numbers in schedule.css, in pixels. blockLines.test.ts checks the stylesheet against them. */
export const BLOCK_PX = {
  /** `--hour` of the week and the day, and of the phone's compact week. */
  hour: 56,
  compactHour: 40,
  /** A block starts 1px below its start and ends 1px above its end. */
  inset: 2,
  /** Week: padding top and bottom, the code's line and every other line; no gap between lines. */
  week: { padding: 10, code: 16, line: 15 },
  /** The phone's compact week: padding top and bottom, and the code's lines. */
  compact: { padding: 4, code: 13 },
  /** Day: the three-line form's padding and gap, the folded form's padding, and every line. */
  day: { padding: 14, gap: 2, foldedPadding: 6, line: 18 },
} as const;

/**
 * The lines a week block can print, in the order it prints them. `where` is the room and the
 * instructor on one line ("MC 4061 · Jeff Orchard"), so an 80-minute block holds all of it.
 */
export type WeekLine = "code" | "section" | "time" | "seats" | "where" | "proposed";

const PRINT_ORDER: readonly WeekLine[] = ["code", "section", "time", "seats", "where", "proposed"];
/** Which lines win the height: the spec's lines (code, section, time, "Proposed") before the optional ones. */
const PRIORITY: readonly WeekLine[] = ["code", "section", "time", "proposed", "seats", "where"];

/**
 * How a week block is laid out: the whole column; one half of a conflict, one word a line; the
 * phone's compact week, the code on two lines; or one half of a conflict in the compact week,
 * which prints nothing (its colour, ring, hatch and 01 tag say it; a tap opens it).
 */
export type WeekLayout = "full" | "half" | "compact" | "compactHalf";

interface LayoutPx {
  hour: number;
  padding: number;
  code: number;
  line: number;
  /** One word a line (the code always, the other lines too when `wordsWrap`). */
  wordsWrap: boolean;
  /** The lines this layout can print besides the code. */
  prints: ReadonlySet<WeekLine>;
}

const LAYOUTS: Readonly<Record<Exclude<WeekLayout, "compactHalf">, LayoutPx>> = {
  full: { hour: BLOCK_PX.hour, ...BLOCK_PX.week, wordsWrap: false, prints: new Set(PRINT_ORDER) },
  // No time (one long word) and no seats; its `where` is the room alone.
  half: { hour: BLOCK_PX.hour, ...BLOCK_PX.week, wordsWrap: true, prints: new Set<WeekLine>(["section", "where", "proposed"]) },
  compact: { hour: BLOCK_PX.compactHour, padding: BLOCK_PX.compact.padding, code: BLOCK_PX.compact.code, line: BLOCK_PX.compact.code, wordsWrap: false, prints: new Set<WeekLine>(["proposed"]) },
};

export interface WeekFit {
  /** The lines to print, in print order: the code first, except in a compact half, which prints none. */
  lines: WeekLine[];
  /** The code prints one word a line (a half or the compact week with room for it); otherwise on one line. */
  codeWraps: boolean;
}

/** The block's height in pixels for its minutes. */
export function blockHeight(minutes: number, hour: number): number {
  return (minutes / 60) * hour - BLOCK_PX.inset;
}

const wordCount = (text: string) => text.trim().split(/\s+/).length;

/**
 * The lines a week block prints: the code, then the others in priority order while they fit, in
 * print order. `texts` holds each line the block could print (labels turned off are left out).
 */
export function weekLines(minutes: number, layout: WeekLayout, texts: Readonly<Partial<Record<WeekLine, string>>>): WeekFit {
  if (layout === "compactHalf") return { lines: [], codeWraps: false };
  const px = LAYOUTS[layout];
  const room = blockHeight(minutes, px.hour) - px.padding;
  const codeWords = wordCount(texts.code ?? "");
  // The code breaks onto its words in a half and on the phone, when the block holds them.
  const codeWraps = layout !== "full" && codeWords * px.code <= room;
  let used = codeWraps ? codeWords * px.code : px.code;
  const chosen = new Set<WeekLine>(["code"]);
  for (const key of PRIORITY) {
    const text = texts[key];
    if (key === "code" || text === undefined || !px.prints.has(key)) continue;
    const height = (px.wordsWrap ? wordCount(text) : 1) * px.line;
    // The first line that does not fit ends the block: what follows it never jumps the queue.
    if (used + height > room) break;
    used += height;
    chosen.add(key);
  }
  return { lines: PRINT_ORDER.filter((key) => chosen.has(key)), codeWraps };
}

/**
 * The Day view's block: three lines (the code and title; the section with room and instructor;
 * time, class and seats), folded into two (the code, title and section; time, class, seats, room
 * and instructor), or the first line alone, whichever is the most that fits.
 */
export type DayForm = "full" | "folded" | "head";

export function dayForm(minutes: number): DayForm {
  const height = blockHeight(minutes, BLOCK_PX.hour);
  const { padding, gap, foldedPadding, line } = BLOCK_PX.day;
  if (3 * line + 2 * gap + padding <= height) return "full";
  return 2 * line + foldedPadding <= height ? "folded" : "head";
}
