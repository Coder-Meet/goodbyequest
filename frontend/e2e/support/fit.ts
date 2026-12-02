/**
 * Measures whether everything inside a container stays inside it (ruling B of 2026-11-26): no part
 * past the container's left or right edge, the container never scrolling sideways, and, unless
 * truncation is allowed, no text cut off inside its own box.
 *
 * The functions here run in the page through `locator.evaluate`, which sends their source text, so
 * each one is self-contained and uses nothing else from this file.
 */

/** The parts of a DOM element the measurement uses: the e2e project has no DOM types. */
export interface MeasuredElement {
  getBoundingClientRect(): { left: number; right: number; top: number; width: number; height: number };
  scrollWidth: number;
  clientWidth: number;
  textContent: string | null;
  tagName: string;
  closest(selector: string): MeasuredElement | null;
  matches(selector: string): boolean;
  parentElement: MeasuredElement | null;
  querySelectorAll(selector: string): Iterable<MeasuredElement>;
}

export interface FitOptions {
  /** An ellipsis is the design there (the schedule picker in a phone's page head): text may be cut off inside its box. */
  allowTruncation?: boolean;
  /**
   * Whether the container's own scroll width counts. Off for a part of a page that is not a scroll
   * container (a table row), whose scroll width also counts a quiet button's invisible 44px hit area.
   */
  checkScroll?: boolean;
}

/**
 * What does not fit inside `container`, as sentences (none when everything fits): the container
 * scrolling sideways, any visible element reaching past its left or right edge (a right-aligned
 * button wider than its footer starts past the left edge, where no scrolling reaches it), and any
 * element too narrow for its own text.
 */
export function overflowProblems(container: MeasuredElement, { allowTruncation = false, checkScroll = true }: FitOptions = {}): string[] {
  const edge = container.getBoundingClientRect();
  const problems: string[] = [];
  const name = (element: MeasuredElement) => `${element.tagName.toLowerCase()} ${JSON.stringify((element.textContent ?? "").trim().slice(0, 40))}`;
  if (checkScroll && container.scrollWidth > container.clientWidth) problems.push(`the container scrolls sideways by ${container.scrollWidth - container.clientWidth}px`);
  for (const element of Array.from(container.querySelectorAll("*"))) {
    const box = element.getBoundingClientRect();
    // Not drawn (display: none, an empty node), or text kept for screen readers only (a 1px box,
    // whether the class is on the element or given to it by a parent's variant).
    if ((box.width <= 1 && box.height <= 1) || element.closest(".sr-only") !== null) continue;
    if (box.left < edge.left - 0.5) problems.push(`${name(element)} starts ${Math.round(edge.left - box.left)}px past the left edge`);
    if (box.right > edge.right + 0.5) problems.push(`${name(element)} ends ${Math.round(box.right - edge.right)}px past the right edge`);
    // A text box scrolls its value by design; everything else must show all of its text. A quiet
    // button's 44px target on phones (`.hit-44`) is an invisible ::after reaching 8px past its right
    // side, which the scroll width counts: those 8px are not text cut off.
    const scrollsItsValue = element.tagName === "INPUT" || element.tagName === "TEXTAREA";
    const slack = element.matches(".hit-44") ? 8.5 : 0.5;
    if (!allowTruncation && !scrollsItsValue && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + slack) {
      problems.push(`${name(element)} is cut off inside its own box (${element.scrollWidth}px of text in ${element.clientWidth}px)`);
    }
  }
  return problems;
}

/**
 * What is wrong with a toast's sentence, as sentences (none when it reads well): it keeps at least a
 * third of the toast's width, shows all of its text, and leaves the toast no taller than `maxHeight`
 * px, eight 20px lines and the padding (a sentence naming an unbroken 60-character schedule beside a
 * long action takes seven on a 360px phone). In the release rehearsal rerun (2026-12-01) an "Open
 * <name>" action that could not shrink left that sentence 0px: one letter a line, a 1616px bar.
 */
export function toastSentenceProblems(toast: MeasuredElement, maxHeight = 180): string[] {
  const box = toast.getBoundingClientRect();
  const [sentence] = Array.from(toast.querySelectorAll("[data-title]"));
  if (sentence === undefined) return ["the toast has no sentence"];
  const problems: string[] = [];
  const width = sentence.getBoundingClientRect().width;
  if (width < box.width / 3) problems.push(`the sentence has ${Math.round(width)}px of the toast’s ${Math.round(box.width)}px`);
  if (sentence.scrollWidth > sentence.clientWidth + 0.5) problems.push(`the sentence is cut off (${sentence.scrollWidth}px of text in ${sentence.clientWidth}px)`);
  if (box.height > maxHeight) problems.push(`the toast is ${Math.round(box.height)}px tall`);
  return problems;
}

/** Whether the element's text is cut off inside it (an ellipsis): wider than the box that shows it. */
export function isTruncated(element: MeasuredElement): boolean {
  return element.scrollWidth > element.clientWidth + 0.5;
}

/** Schedule names at the 60-character limit, as ruling B asks: spaced, with underscores only, and one unbroken word. */
export const LONG_NAMES = {
  spaced: "Winter 2027 backup plans, mostly online, with no 8:30 starts",
  underscored: "W27_backup_plan_mostly_online_no_830_starts_and_no_fridays_x",
  unbroken: "Winter2027backupplanmostlyonlinewithno830startsxxxxxxxxxxxxx",
} as const;

/**
 * Messages a student may send that hold no break point: a 60-character word and a pasted link with a
 * query string. A turn sized by its longest word would push the page sideways (G-23).
 */
export const LONG_MESSAGES = {
  unbroken: LONG_NAMES.unbroken,
  link: "https://uwflow.com/course/cs341?some=long&query=string&that=keeps&going=on",
} as const;

/** The widths ruling B names: two phones and a laptop. */
export const FIT_WIDTHS = [1280, 390, 360] as const;
