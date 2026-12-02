/**
 * The arithmetic of the explorer's windowed list (ruling 13k): where each row starts, and which rows
 * to draw for a view. Rows are drawn in page order with spacers standing in for the rest, so the list
 * keeps its full height and every drawn row sits where it would with all of them drawn.
 */

/** A run of rows to draw, from `start` to `end` inclusive, by index. */
export interface RowRun {
  start: number;
  end: number;
}

/** The part of the list in view, in pixels from the list's own top. */
export interface ListView {
  top: number;
  bottom: number;
}

/**
 * Where each row starts and where the list ends: `offsets[i]` is the top of row `i`, and
 * `offsets[heights.length]` the list's height.
 */
export function rowOffsets(heights: readonly number[]): Float64Array {
  const offsets = new Float64Array(heights.length + 1);
  for (let index = 0; index < heights.length; index += 1) offsets[index + 1] = (offsets[index] ?? 0) + (heights[index] ?? 0);
  return offsets;
}

/** The row that holds the pixel `y` (the last row for anything past the end, the first before the top). */
export function rowAt(offsets: Float64Array, y: number): number {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((offsets[middle] ?? 0) <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface WindowOptions {
  /** Drawn beyond each edge of the view, in pixels. */
  overscanPx: number;
  /** Drawn beyond the rows the view and its overscan reach, on each side. */
  overscanRows: number;
}

/**
 * The rows to draw for `view`: those it and its overscan reach, plus `overscanRows` more on each
 * side, so the next row is always there for Tab and for a screen reader moving on. Null when the
 * list is empty.
 */
export function windowRun(offsets: Float64Array, view: ListView, { overscanPx, overscanRows }: WindowOptions): RowRun | null {
  const count = offsets.length - 1;
  if (count <= 0) return null;
  const first = rowAt(offsets, view.top - overscanPx);
  const last = rowAt(offsets, Math.max(view.top, view.bottom + overscanPx - 1));
  return { start: Math.max(0, first - overscanRows), end: Math.min(count - 1, last + overscanRows) };
}

/**
 * The runs to draw: the window, and the row that holds keyboard focus with `overscanRows` rows on
 * each side when it is outside the window, so scrolling away never takes focus out of the page and
 * Tab or Shift+Tab from it still reaches the next row. In page order, merged where they meet.
 */
export function rowRuns(window: RowRun | null, pinned: number | null, { overscanRows, count }: { overscanRows: number; count: number }): RowRun[] {
  if (window === null) return [];
  if (pinned === null) return [window];
  const near = { start: Math.max(0, pinned - overscanRows), end: Math.min(count - 1, pinned + overscanRows) };
  if (near.start <= window.end + 1 && near.end >= window.start - 1) {
    return [{ start: Math.min(window.start, near.start), end: Math.max(window.end, near.end) }];
  }
  return near.start < window.start ? [near, window] : [window, near];
}
