import { type RefObject, useEffect } from "react";
import { useAutoScroll } from "@/lib/hooks/useAutoScroll";

/** Within this many pixels of the end counts as reading at the end (as `useAutoScroll` counts it). */
const AT_END_SLACK_PX = 48;

/**
 * The shell's <main>, which scrolls every /app page. jsdom has no `scrollTo`, and the hook it is
 * handed to calls it, so other packages' tests that render the chat would crash without this check.
 */
function scrollerOf(page: RefObject<HTMLElement>): HTMLElement | null {
  const main = page.current?.closest("main") ?? null;
  return main !== null && "scrollTo" in main ? main : null;
}

interface ConversationScroll {
  /** Changes when the conversation grows by a row. */
  grew: string;
  /** Changes when another conversation opens, or the open one has loaded. */
  opened: string;
  /** False for a new chat with nothing asked yet, which is read from its top. */
  follow: boolean;
}

/**
 * Keeps the conversation at its newest message (CH-33): new messages come into view while the
 * reader is at the end, never while they read older ones, and a chat opens at its end. A new chat
 * opens at the top, where the welcome starts. An answer can also grow after it is printed (its
 * course chips and proposal card are kept in a store written just after), so growth of the page is
 * followed too, as long as the reader is at the end.
 */
export function useConversationScroll(page: RefObject<HTMLElement>, { grew, opened, follow }: ConversationScroll): void {
  const { ref: setScroller, scrollToBottom } = useAutoScroll<HTMLElement>(grew);

  useEffect(() => {
    setScroller(follow ? scrollerOf(page) : null);
  }, [page, follow, setScroller]);

  useEffect(() => {
    if (follow) scrollToBottom();
    else scrollerOf(page)?.scrollTo({ top: 0 });
  }, [opened, follow, page, scrollToBottom]);

  useEffect(() => {
    const content = page.current;
    const scroller = scrollerOf(page);
    if (!follow || content === null || scroller === null) return;
    // Whether the reader was at the end is read from where they are against the height before
    // this growth, not from state a scroll in the same frame may not have updated yet.
    let height = scroller.scrollHeight;
    const observer = new ResizeObserver(() => {
      const wasAtEnd = scroller.scrollTop + scroller.clientHeight >= height - AT_END_SLACK_PX;
      height = scroller.scrollHeight;
      if (wasAtEnd) scrollToBottom();
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [page, follow, scrollToBottom]);
}
