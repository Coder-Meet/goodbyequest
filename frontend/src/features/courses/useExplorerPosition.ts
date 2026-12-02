import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavigationType, useLocation, useNavigationType } from "react-router-dom";
import { recallExplorer, rememberExplorer } from "./lib/explorerMemory";
import { anchorDrift, anchorIn, scrollerOf, type ViewAnchor } from "./lib/scrollRoot";

export interface ExplorerPosition {
  /** Put on the page's root element: the scroller is found from it. */
  rootRef: RefObject<HTMLDivElement>;
  /** Course ids whose sections are all shown (CO-28). */
  expanded: ReadonlySet<string>;
  setExpanded: (courseId: string, open: boolean) => void;
  /** Where the scroll will be put once the results show: the remembered place, else the top. */
  initialScrollTop: number;
}

/** Scroll events fire on the window for the document's own scroller, on the element otherwise. */
function scrollEventTarget(scroller: Element): Element | Window {
  return scroller === document.documentElement || scroller === document.scrollingElement ? window : scroller;
}

/**
 * Keeps the explorer's place per history entry (CO-19). Leaving an entry remembers how far the list
 * was scrolled and which courses were open; coming back to it (Back from a course, or the browser's
 * Back) puts both back once the list they were measured against is on screen again. A new visit
 * starts at the top, whatever the shell's scroller held for the previous page; a search typed or
 * filtered in place (which replaces the entry) leaves the scroll where the student has it.
 *
 * `ready`: the current search's own results are on screen (not loading, not the previous search's).
 */
export function useExplorerPosition(ready: boolean): ExplorerPosition {
  const { key } = useLocation();
  const navigationType = useNavigationType();
  const rootRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpandedCourses] = useState<ReadonlySet<string>>(() => new Set(recallExplorer(key)?.expanded));
  // Arriving with a remembered place always restores it (see the placing below).
  const [initialScrollTop] = useState(() => recallExplorer(key)?.scrollTop ?? 0);
  // Updated as the student scrolls and opens courses; read when the entry is left.
  const place = useRef({ scrollTop: 0, expanded });
  const placedFor = useRef<string | null>(null);

  useEffect(() => {
    place.current.expanded = expanded;
  }, [expanded]);

  useEffect(() => {
    if (rootRef.current === null) return;
    const scroller = scrollerOf(rootRef.current);
    const current = place.current;
    const record = () => {
      current.scrollTop = scroller.scrollTop;
    };
    const target = scrollEventTarget(scroller);
    target.addEventListener("scroll", record, { passive: true });
    return () => target.removeEventListener("scroll", record);
  }, []);

  // A layout effect, so leaving an entry is remembered before the next entry's placing below resets
  // the scroll, and while the rows are still on the page to measure.
  useLayoutEffect(() => {
    const current = place.current;
    const root = rootRef.current;
    return () => {
      const anchor = root === null ? null : anchorIn(root, scrollerOf(root));
      rememberExplorer(key, { scrollTop: current.scrollTop, anchor, expanded: [...current.expanded] });
    };
  }, [key]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null || placedFor.current === key) return;
    const scroller = scrollerOf(root);
    const arriving = placedFor.current === null;
    const snapshot = recallExplorer(key);
    const scrollTo = (top: number, anchor: ViewAnchor | null = null) => {
      scroller.scrollTop = top;
      if (anchor !== null) scroller.scrollTop += anchorDrift(root, scroller, anchor);
      place.current.scrollTop = scroller.scrollTop;
      placedFor.current = key;
    };
    if (snapshot !== undefined && (arriving || navigationType === NavigationType.Pop)) {
      if (ready) scrollTo(snapshot.scrollTop, snapshot.anchor);
    } else if (arriving || navigationType === NavigationType.Push) {
      scrollTo(0);
    } else {
      placedFor.current = key;
    }
  }, [key, navigationType, ready]);

  const setExpanded = useCallback((courseId: string, open: boolean) => {
    setExpandedCourses((current) => {
      const next = new Set(current);
      if (open) next.add(courseId);
      else next.delete(courseId);
      return next;
    });
  }, []);

  return { rootRef, expanded, setExpanded, initialScrollTop };
}
