/** A stretch of a day in minutes since midnight; `end` is exclusive, so 10:00–11:00 and 11:00–12:00 do not meet. */
export interface TimeSpan {
  start: number;
  end: number;
}

export interface Placement {
  /** 0 is the left. */
  column: number;
  /** Columns in this item's overlap group; the item is `1 / columns` of the day wide. */
  columns: number;
}

/**
 * Side-by-side layout for one day (SC-27, SC-28). Items that overlap, directly or through a chain
 * (A meets B, B meets C), form a group; the group gets as many columns as it ever needs at once,
 * and each item takes the leftmost column that is free when it starts. Every item in a group has
 * the same width, so none covers another: A 10:00–11:00, B 10:30–11:30 and C 11:00–12:00 give A
 * and C the left column and B the right one.
 *
 * Returns placements in the order of `items`.
 */
export function placeSideBySide(items: readonly TimeSpan[]): Placement[] {
  const order = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.start - b.item.start || b.item.end - a.item.end || a.index - b.index);
  const placements: Placement[] = new Array<Placement>(items.length);

  let group: { index: number; column: number }[] = [];
  let columnEnds: number[] = [];
  let groupEnd = -Infinity;
  const closeGroup = () => {
    for (const member of group) placements[member.index] = { column: member.column, columns: columnEnds.length };
    group = [];
    columnEnds = [];
  };

  for (const { item, index } of order) {
    if (item.start >= groupEnd) {
      closeGroup();
      groupEnd = -Infinity;
    }
    const free = columnEnds.findIndex((end) => end <= item.start);
    const column = free === -1 ? columnEnds.length : free;
    columnEnds[column] = item.end;
    group.push({ index, column });
    groupEnd = Math.max(groupEnd, item.end);
  }
  closeGroup();
  return placements;
}

/** Hours of the grid: from the start of `from` to the start of `to` (24 is midnight). */
export interface HourRange {
  from: number;
  to: number;
}

/**
 * The hours the grid draws (SC-29). With "Fit to my classes" on, the student's hours grow to hold
 * every meeting, and never become smaller than what they chose; with it off they are exactly the
 * chosen hours, and meetings outside them are reported instead (`outsideHours`).
 */
export function gridHours(chosen: HourRange, spans: readonly TimeSpan[], fit: boolean): HourRange {
  if (!fit || spans.length === 0) return chosen;
  const earliest = Math.min(...spans.map((span) => span.start));
  const latest = Math.max(...spans.map((span) => span.end));
  return { from: Math.min(chosen.from, Math.floor(earliest / 60)), to: Math.max(chosen.to, Math.min(24, Math.ceil(latest / 60))) };
}

/** Whether a meeting does not fit inside the hours, wholly or in part. */
export function isOutside(span: TimeSpan, hours: HourRange): boolean {
  return span.start < hours.from * 60 || span.end > hours.to * 60;
}
