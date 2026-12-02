import { type MouseEvent, type RefObject, useEffect, useRef, useState } from "react";
import { formatCount } from "@/lib/format";
import { isPlainClick } from "../lib/clicks";
import { chapterAt, isScrolledToEnd } from "../lib/reading";
import type { ChapterId, ChapterLink } from "../lib/summary";
import { chapterHeadingId } from "./Chapter";

/** How far under the strip's bottom edge a chapter's top must have scrolled for it to be the one being read. */
const READING_SLACK = 16;

/**
 * The chapter being read, from where the chapters sit under the strip as the page scrolls or the
 * window changes size. The page scrolls inside the shell's `<main>`, so that is what is listened to.
 */
function useReadingChapter(chapters: readonly ChapterLink[], strip: RefObject<HTMLElement>): ChapterId | null {
  const [reading, setReading] = useState<ChapterId | null>(chapters[0]?.id ?? null);
  useEffect(() => {
    const nav = strip.current;
    const scroller = nav?.closest("main");
    if (nav == null || scroller == null) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const tops = chapters.flatMap(({ id }) => {
        const section = document.getElementById(id);
        return section === null ? [] : [{ id, top: section.getBoundingClientRect().top }];
      });
      setReading(chapterAt(tops, nav.getBoundingClientRect().bottom + READING_SLACK, isScrolledToEnd(scroller)));
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // A rotated phone or a resized window moves the chapters without a scroll.
    window.addEventListener("resize", onScroll);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [chapters, strip]);
  return reading;
}

/**
 * The sticky "On this page" strip (DESIGN-SPEC f, Professor; e, Tabs): a link per chapter the page
 * has, the one being read marked with an ink rule and `aria-current`. A link scrolls to its chapter
 * and moves focus to the chapter's heading without adding a history entry, so "Back" still leaves
 * the page (PR-03).
 */
export function AnchorStrip({ chapters }: { chapters: readonly ChapterLink[] }) {
  const strip = useRef<HTMLElement>(null);
  const reading = useReadingChapter(chapters, strip);

  const jump = (event: MouseEvent<HTMLAnchorElement>, id: ChapterId) => {
    const target = document.getElementById(id);
    if (target === null || !isPlainClick(event)) return;
    event.preventDefault();
    target.scrollIntoView({ block: "start" });
    document.getElementById(chapterHeadingId(id))?.focus({ preventScroll: true });
  };

  return (
    <nav ref={strip} aria-label="On this page" className="pf-toc">
      {chapters.map((chapter) => (
        <a
          key={chapter.id}
          href={`#${chapter.id}`}
          aria-current={chapter.id === reading ? "location" : undefined}
          onClick={(event) => jump(event, chapter.id)}
        >
          {chapter.label}
          {/* A space for the accessible name ("Courses 3"); the flex gap draws the visible one. */}
          {chapter.count !== undefined && " "}
          {chapter.count !== undefined && <span className="font-mono text-data text-subtle tabular">{formatCount(chapter.count)}</span>}
        </a>
      ))}
    </nav>
  );
}
