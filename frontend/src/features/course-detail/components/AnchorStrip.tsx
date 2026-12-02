import { type MouseEvent, useEffect, useState } from "react";
import { formatCount } from "@/lib/format";
import { type ChapterId, isChapterId } from "./Chapter";

export interface AnchorItem {
  id: ChapterId;
  label: string;
  /** Shown after the label in mono: "Sections 9". */
  count?: number;
}

/** Whether `scroller` is scrolled to its end, allowing for fractional scroll positions. */
const isAtEnd = (scroller: Element) => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2;

/**
 * The chapter being read: the first, in page order, that crosses a band from under the page head and
 * the strip down to about a third of the screen (the prototype's band). At the end of the page it is
 * the last chapter, which is usually too short to reach the band.
 */
function useCurrentChapter(ids: readonly ChapterId[]): ChapterId | null {
  const [current, setCurrent] = useState<ChapterId | null>(ids[0] ?? null);
  // A string, so the effect runs again only when the chapters themselves change.
  const order = ids.join(" ");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const chapters = order.split(" ").filter(isChapterId);
    const last = chapters.at(-1);
    const inBand = new Set<string>();
    let atEnd = false;
    const mark = () => {
      const reading = atEnd ? last : chapters.find((id) => inBand.has(id));
      if (reading !== undefined) setCurrent(reading);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) inBand.add(entry.target.id);
          else inBand.delete(entry.target.id);
        }
        mark();
      },
      { rootMargin: "-120px 0px -65% 0px" },
    );
    for (const id of chapters) {
      const target = document.getElementById(id);
      if (target !== null) observer.observe(target);
    }
    // Scroll events do not bubble; listening in the capture phase hears whichever element scrolls the page.
    const onScroll = (event: Event) => {
      const scroller = event.target instanceof Element ? event.target : document.scrollingElement;
      const lastChapter = last === undefined ? null : document.getElementById(last);
      if (scroller === null || lastChapter === null || !scroller.contains(lastChapter)) return;
      const ended = isAtEnd(scroller);
      if (ended === atEnd) return;
      atEnd = ended;
      mark();
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [order]);
  return current;
}

/**
 * The sticky "On this page" strip (DESIGN-SPEC f, Course; e, Tabs): one link per chapter the course
 * has, the one being read marked with an ink rule and `aria-current`. A link scrolls to its chapter
 * and moves focus to its heading without adding a history entry, so the page's back control still
 * returns to where the student came from.
 */
export function AnchorStrip({ items }: { items: readonly AnchorItem[] }) {
  const current = useCurrentChapter(items.map((item) => item.id));

  const jump = (event: MouseEvent<HTMLAnchorElement>, id: ChapterId) => {
    const target = document.getElementById(id);
    if (target === null || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    target.scrollIntoView({ block: "start" });
    document.getElementById(`${id}-heading`)?.focus({ preventScroll: true });
  };

  return (
    <nav aria-label="On this page" className="cd-toc">
      {items.map((item) => (
        <a key={item.id} href={`#${item.id}`} aria-current={item.id === current ? "location" : undefined} onClick={(event) => jump(event, item.id)}>
          {item.label}
          {item.count !== undefined && <span className="font-mono text-data text-subtle">{formatCount(item.count)}</span>}
        </a>
      ))}
    </nav>
  );
}
