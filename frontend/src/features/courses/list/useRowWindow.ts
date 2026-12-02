import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { scrollerOf } from "../lib/scrollRoot";
import { type ListView, rowOffsets, type RowRun, rowRuns, windowRun, type WindowOptions } from "./rowWindow";

/**
 * About one screen drawn beyond each edge of the view, and two rows more, so a fling or Tab never
 * reaches a row that is not there yet, and rows arrive one or two at a time as the list moves.
 */
const OVERSCAN: WindowOptions = { overscanPx: 800, overscanRows: 2 };

const ROW = "[data-course-id]";

/**
 * Every row's height as last drawn, by course id, for the life of the tab: Back from a course finds
 * the list laid out exactly as it was left, so the explorer's memory puts the same row at the top.
 * The heights belong to one width of the list; another width starts again.
 */
let drawn: { width: number; heights: ReadonlyMap<string, number> } = { width: -1, heights: new Map() };

/** For tests, which open many lists in one module. */
export function forgetRowHeights(): void {
  drawn = { width: -1, heights: new Map() };
}

const isDocumentScroller = (scroller: Element) => scroller === document.documentElement || scroller === document.scrollingElement;

/** The part of the list in view, from the list's own top; null when nothing is laid out (jsdom). */
function viewOf(container: HTMLElement, scroller: Element): ListView | null {
  const height = scroller.clientHeight;
  if (height === 0) return null;
  const listTop = container.getBoundingClientRect().top - (isDocumentScroller(scroller) ? 0 : scroller.getBoundingClientRect().top);
  return { top: -listTop, bottom: height - listTop };
}

/**
 * Before the list is on the page: about what will be in view once the scroller is at `scrollTop`.
 * The rows above the list (the head and the toolbar) are not counted; the overscan covers them.
 */
function expectedView(scrollTop: number): ListView | null {
  const height = document.documentElement.clientHeight;
  return height === 0 ? null : { top: scrollTop, bottom: scrollTop + height };
}

const sameRun = (a: RowRun | null, b: RowRun | null) => a?.start === b?.start && a?.end === b?.end;

function rowIdOf(target: EventTarget | null): string | null {
  return target instanceof Element ? (target.closest<HTMLElement>(ROW)?.dataset.courseId ?? null) : null;
}

export interface RowWindowOptions {
  /** A row's height before it is first drawn. */
  estimate: number;
  /** Where the scroller will be when the list first shows: the place Back returns to, else 0. */
  initialScrollTop: number;
}

export interface RowWindow {
  /** For the element that holds the rows and the spacers between them, starting with the first. */
  containerRef: (element: HTMLElement | null) => void;
  /** For each drawn row's element, which carries `data-course-id`: its height is measured. */
  measureRef: (element: HTMLElement | null) => void;
  /** The rows to draw, in page order. */
  runs: RowRun[];
  /** Where row `i` starts; the last entry is the list's full height. */
  offsets: Float64Array;
}

/**
 * The explorer's windowed list (ruling 13k): only the rows near the view are drawn, with spacers as
 * tall as the rest, so a list of thousands of courses costs what a few screens of it cost. Rows stay
 * in page order (reading order is unchanged), the row holding keyboard focus stays drawn wherever
 * the list is scrolled, and where nothing is laid out (jsdom) every row is drawn.
 */
export function useRowWindow(ids: readonly string[], { estimate, initialScrollTop }: RowWindowOptions): RowWindow {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<ListView | null>(() => expectedView(initialScrollTop));
  const [heights, setHeights] = useState(drawn.heights);
  const [pinned, setPinned] = useState<string | null>(null);

  const offsets = useMemo(() => rowOffsets(ids.map((id) => heights.get(id) ?? estimate)), [ids, estimate, heights]);
  const around = view === null ? (ids.length === 0 ? null : { start: 0, end: ids.length - 1 }) : windowRun(offsets, view, OVERSCAN);
  const pinnedIndex = pinned === null ? -1 : ids.indexOf(pinned);
  const runs = rowRuns(around, pinnedIndex === -1 ? null : pinnedIndex, { overscanRows: OVERSCAN.overscanRows, count: ids.length });

  // The offsets the scroll handler reads, kept current without subscribing it again each render.
  const latestOffsets = useRef(offsets);
  useLayoutEffect(() => {
    latestOffsets.current = offsets;
  });
  // The rows the last view asked for: compared with the next view's, not with the rows drawn now,
  // which lag behind until React renders (two scrolls in one frame would otherwise leave the old rows).
  const requested = useRef(around);

  const scroller = useMemo(() => (container === null ? null : scrollerOf(container)), [container]);

  /** Moves the window to the view, re-rendering only when that changes which rows are drawn. */
  const follow = useCallback(() => {
    if (container === null || scroller === null) return;
    const next = viewOf(container, scroller);
    const run = next === null ? null : windowRun(latestOffsets.current, next, OVERSCAN);
    if (next !== null && sameRun(run, requested.current)) return;
    requested.current = run;
    setView(next);
  }, [container, scroller]);

  useEffect(() => {
    if (scroller === null) return;
    const target = isDocumentScroller(scroller) ? window : scroller;
    target.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", follow);
    return () => {
      target.removeEventListener("scroll", follow);
      window.removeEventListener("resize", follow);
    };
  }, [scroller, follow]);

  // After the rows or their heights change, and after the explorer's memory has put the scroll back
  // (a layout effect of the page, which runs before this).
  useEffect(() => {
    follow();
  }, [follow, offsets]);

  // Every element whose size is measured: the container and the drawn rows. The observer is made in
  // an effect, so a remount (StrictMode's in development) observes them again with a new one; the
  // callback refs, which do not run again, only add to the set.
  const measured = useRef(new Set<HTMLElement>());
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver((entries, self) => {
      const rowOf = (target: Element) => (target instanceof HTMLElement ? target.dataset.courseId : undefined);
      // The container first: another width lays every row out again, so the heights start over.
      const box = entries.find((entry) => entry.target.isConnected && rowOf(entry.target) === undefined);
      let width = drawn.width;
      let heights: Map<string, number> | null = null;
      if (box !== undefined && Math.round(box.contentRect.width) !== width) {
        width = Math.round(box.contentRect.width);
        heights = new Map();
      }
      for (const { target, borderBoxSize } of entries) {
        if (!target.isConnected) {
          self.unobserve(target);
          if (target instanceof HTMLElement) measured.current.delete(target);
          continue;
        }
        const id = rowOf(target);
        if (id === undefined) continue;
        const height = borderBoxSize[0]?.blockSize ?? target.getBoundingClientRect().height;
        if (height > 0 && Math.abs(((heights ?? drawn.heights).get(id) ?? -1) - height) >= 0.5) {
          heights ??= new Map(drawn.heights);
          heights.set(id, height);
        }
      }
      if (heights === null) return;
      drawn = { width, heights };
      setHeights(heights);
    });
    for (const element of measured.current) {
      if (element.isConnected) sizes.observe(element);
      else measured.current.delete(element);
    }
    observer.current = sizes;
    return () => {
      sizes.disconnect();
      observer.current = null;
    };
  }, []);

  const observe = useCallback((element: HTMLElement) => {
    measured.current.add(element);
    observer.current?.observe(element);
  }, []);

  const measureRef = useCallback(
    (element: HTMLElement | null) => {
      if (element !== null) observe(element);
    },
    [observe],
  );

  const containerRef = useCallback(
    (element: HTMLElement | null) => {
      setContainer(element);
      if (element !== null) observe(element);
    },
    [observe],
  );

  useEffect(() => {
    if (container === null) return;
    const onFocusIn = (event: FocusEvent) => setPinned(rowIdOf(event.target));
    const onFocusOut = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node && container.contains(event.relatedTarget))) setPinned(null);
    };
    container.addEventListener("focusin", onFocusIn);
    container.addEventListener("focusout", onFocusOut);
    return () => {
      container.removeEventListener("focusin", onFocusIn);
      container.removeEventListener("focusout", onFocusOut);
    };
  }, [container]);

  return { containerRef, measureRef, runs, offsets };
}
