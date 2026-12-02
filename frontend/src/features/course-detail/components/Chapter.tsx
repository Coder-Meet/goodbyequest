import type { ReactNode } from "react";

/** The chapters of a course page, in reading order. Each id is also the target of its anchor. */
const CHAPTER_IDS = ["sections", "requirements", "ratings", "professors", "reviews", "more"] as const;

export type ChapterId = (typeof CHAPTER_IDS)[number];

export function isChapterId(value: string): value is ChapterId {
  return (CHAPTER_IDS as readonly string[]).includes(value);
}

export interface ChapterProps {
  id: ChapterId;
  title: string;
  /** The margin note: where the chapter's data comes from and what it does not say. */
  note: ReactNode;
  /** Beside the heading, on its baseline: "By type, then number", "6 of 20 · from UW Flow". */
  aside?: ReactNode;
  children: ReactNode;
}

/**
 * One chapter of the course page (DESIGN-SPEC f, Course): the heading on a 2px ink rule, a margin
 * note at its left on wide screens (under the heading on narrow ones), then the content. Chapters
 * carry no numbers: their order is not a sequence the reader follows.
 */
export function Chapter({ id, title, note, aside, children }: ChapterProps) {
  const headingId = `${id}-heading`;
  return (
    <section id={id} aria-labelledby={headingId} className="cd-chap">
      <header className="cd-chap__head">
        <h2 id={headingId} tabIndex={-1} className="text-title-2 focus-visible:outline-none">
          {title}
        </h2>
        {aside}
      </header>
      <div className="cd-chap__note text-small text-muted-foreground">{note}</div>
      <div className="cd-chap__body">{children}</div>
    </section>
  );
}
