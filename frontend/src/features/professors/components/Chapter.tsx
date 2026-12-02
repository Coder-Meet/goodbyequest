import type { ReactNode } from "react";
import type { ChapterId } from "../lib/summary";

/** The id of a chapter's heading, which the anchor strip moves focus to. */
export const chapterHeadingId = (id: ChapterId) => `${id}-heading`;

interface ChapterProps {
  id: ChapterId;
  title: string;
  /** The margin note: where the chapter's figures come from and what they do not say. */
  note: string;
  /** Beside the heading, on its baseline: "5 written · from UW Flow". */
  aside?: ReactNode;
  children: ReactNode;
}

/**
 * One chapter of the page (DESIGN-SPEC f, Professor): the heading on a 2px ink rule, the margin
 * note at its left on wide screens and under it on narrow ones, then the content. No numbers: the
 * chapters are not steps.
 */
export function Chapter({ id, title, note, aside, children }: ChapterProps) {
  const headingId = chapterHeadingId(id);
  return (
    <section id={id} aria-labelledby={headingId} className="pf-chap">
      <header className="pf-chap__head">
        <h2 id={headingId} tabIndex={-1} className="text-title-2 focus-visible:outline-none">
          {title}
        </h2>
        {aside}
      </header>
      <p className="pf-chap__note text-small text-muted-foreground">{note}</p>
      <div className="pf-chap__body">{children}</div>
    </section>
  );
}
