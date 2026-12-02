import { useCallback, useEffect, useState } from "react";

export interface InViewOptions {
  /** Grows (or shrinks) the viewport used for the test, as CSS margins: "200px 0px". */
  rootMargin?: string;
  threshold?: number;
  /** Stop watching after the first time the element comes into view. */
  once?: boolean;
}

export interface InView<E extends Element> {
  /** Put this on the element to watch. */
  ref: (element: E | null) => void;
  inView: boolean;
}

/**
 * Whether an element is in (or near) the viewport. Where IntersectionObserver does not exist,
 * everything counts as in view, so content that waits for it still loads.
 */
export function useInView<E extends Element = HTMLElement>({
  rootMargin = "0px",
  threshold = 0,
  once = false,
}: InViewOptions = {}): InView<E> {
  const [element, setElement] = useState<E | null>(null);
  const [inView, setInView] = useState(false);
  const ref = useCallback((node: E | null) => setElement(node), []);
  const done = once && inView;

  useEffect(() => {
    if (element === null || done) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setInView(visible);
        if (visible && once) observer.disconnect();
      },
      { rootMargin, threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, rootMargin, threshold, once, done]);

  return { ref, inView };
}
