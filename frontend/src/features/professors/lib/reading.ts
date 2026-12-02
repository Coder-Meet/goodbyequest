import type { ChapterId } from "./summary";

/**
 * The chapter being read: the last one whose top has scrolled up to the reading line (just under
 * the sticky strip), or the first while none has. At the end of the page it is the last chapter,
 * which is often too short to reach the line.
 */
export function chapterAt(tops: readonly { id: ChapterId; top: number }[], line: number, scrolledToEnd: boolean): ChapterId | null {
  const last = tops.at(-1);
  if (last === undefined) return null;
  if (scrolledToEnd) return last.id;
  return tops.reduce((reading, { id, top }) => (top <= line ? id : reading), tops[0]?.id ?? last.id);
}

/**
 * Whether the page has been scrolled to its end, allowing for fractional scroll positions. A page
 * that does not scroll at all is at its top, not its end, so its first chapter stays the one read.
 */
export function isScrolledToEnd({ scrollTop, scrollHeight, clientHeight }: Pick<Element, "scrollTop" | "scrollHeight" | "clientHeight">): boolean {
  return scrollTop > 0 && scrollHeight - scrollTop - clientHeight < 2;
}
