const SCROLLING = /(auto|scroll|overlay)/;

/**
 * The element that scrolls `element`: the shell's `<main>` in the app, or the document when no
 * ancestor scrolls by itself.
 */
export function scrollRootOf(element: Element): Element | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    if (SCROLLING.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

/** The scroll root as something to read and set `scrollTop` on. */
export function scrollerOf(element: Element): Element {
  // `scrollingElement` is missing in some engines (jsdom among them); the root element scrolls there.
  return scrollRootOf(element) ?? document.scrollingElement ?? document.documentElement;
}

type VisibilityListener = (visible: boolean) => void;

export interface VisibilityWatcher {
  /** Calls `onChange` whenever `element` comes into or leaves view. Returns the way to stop. */
  watch: (element: Element, onChange: VisibilityListener) => () => void;
  disconnect: () => void;
}

/**
 * One IntersectionObserver for many elements, rooted on the element that scrolls them, so the look-
 * ahead `rootMargin` really reaches past the edge of the list (BUG-63: measured against the window,
 * an inner scroller clips its children before any margin applies). Where IntersectionObserver does
 * not exist (no browser the app supports; jsdom), nothing counts as in view: every row of a long list
 * asking for its sections at once is the flood of UW API calls the in-view rule is there to prevent.
 */
export function createVisibilityWatcher(rootMargin: string): VisibilityWatcher {
  const listeners = new Map<Element, VisibilityListener>();
  let observer: IntersectionObserver | null = null;

  const observerFor = (element: Element) => {
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
      },
      { root: scrollRootOf(element), rootMargin },
    );
    return observer;
  };

  return {
    watch(element, onChange) {
      if (typeof IntersectionObserver === "undefined") return () => undefined;
      const watching = observerFor(element);
      listeners.set(element, onChange);
      watching.observe(element);
      return () => {
        listeners.delete(element);
        watching.unobserve(element);
      };
    },
    disconnect() {
      observer?.disconnect();
      observer = null;
      listeners.clear();
    },
  };
}

/**
 * Whether `element` is now within `lookaheadPx` below the bottom of its scroller's view, measured on
 * the spot. An observer's answer can be a frame old: right after a page of results lands, it still
 * says the end of the list is in reach although that end has just moved a page further down.
 */
export function isWithinReach(element: Element, lookaheadPx: number): boolean {
  const root = scrollRootOf(element);
  const bottom = root === null ? window.innerHeight : root.getBoundingClientRect().bottom;
  return element.getBoundingClientRect().top <= bottom + lookaheadPx;
}

/** A course row near the top of the view, and how far below the view's top edge its own top sat. */
export interface ViewAnchor {
  courseId: string;
  offset: number;
}

const COURSE_ROW = "[data-course-id]";

function viewTop(scroller: Element): number {
  return scroller === document.documentElement || scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
}

/** The first course row inside `root` still showing at the top of the scroller's view. */
export function anchorIn(root: Element, scroller: Element): ViewAnchor | null {
  const top = viewTop(scroller);
  for (const row of root.querySelectorAll<HTMLElement>(COURSE_ROW)) {
    const box = row.getBoundingClientRect();
    if (box.bottom > top && row.dataset.courseId !== undefined) return { courseId: row.dataset.courseId, offset: box.top - top };
  }
  return null;
}

/** How far to scroll so the anchor's row sits where it sat; 0 when that row is not on the page. */
export function anchorDrift(root: Element, scroller: Element, anchor: ViewAnchor): number {
  const row = [...root.querySelectorAll<HTMLElement>(COURSE_ROW)].find((candidate) => candidate.dataset.courseId === anchor.courseId);
  return row === undefined ? 0 : row.getBoundingClientRect().top - viewTop(scroller) - anchor.offset;
}
