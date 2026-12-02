import { type RefCallback, useCallback, useEffect, useRef, useState } from "react";

/** Within this many pixels of the end counts as "at the bottom". */
const PINNED_SLACK = 48;

export interface AutoScroll<E extends HTMLElement> {
  /** Put this on the scrolling container. */
  ref: RefCallback<E>;
  /** False once the reader has scrolled up to read; new content then leaves them where they are. */
  atBottom: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
}

/**
 * Keeps a scrolling list (a conversation) at its end while new content arrives, unless the reader
 * has scrolled up. Pass anything that changes when the content grows as `trigger`.
 */
export function useAutoScroll<E extends HTMLElement = HTMLDivElement>(trigger: unknown): AutoScroll<E> {
  const [container, setContainer] = useState<E | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const pinned = useRef(true);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "auto") => {
      if (container === null) return;
      container.scrollTo({ top: container.scrollHeight, behavior });
      pinned.current = true;
      setAtBottom(true);
    },
    [container],
  );

  useEffect(() => {
    if (container === null) return;
    const onScroll = () => {
      const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
      pinned.current = distance <= PINNED_SLACK;
      setAtBottom(pinned.current);
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, [container]);

  useEffect(() => {
    if (pinned.current) scrollToBottom();
  }, [trigger, scrollToBottom]);

  return { ref: setContainer, atBottom, scrollToBottom };
}
