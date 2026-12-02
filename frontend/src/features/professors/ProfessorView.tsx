import { useMemo } from "react";
import type { Term } from "@/api";
import { useDocumentTitle } from "@/app/useDocumentTitle";
import type { Professor } from "@/domain/professor";
import { PageOfflineStrip } from "@/shell/PageOfflineStrip";
import { AnchorStrip } from "./components/AnchorStrip";
import { CoursesChapter } from "./components/CoursesChapter";
import { ProfessorHead } from "./components/ProfessorHead";
import { ProfessorHero } from "./components/ProfessorHero";
import { RatingsChapter } from "./components/RatingsChapter";
import { ReviewsChapter } from "./components/ReviewsChapter";
import { nothingYetSentence, whoIs } from "./lib/copy";
import { type ChapterId, chaptersOf } from "./lib/summary";

interface ProfessorViewProps {
  professor: Professor;
  term: Term;
  /** When the professor was fetched, for the offline strip. */
  dataUpdatedAt: number;
}

/**
 * The professor page with its data (map 2.9; DESIGN-SPEC f, Professor): the head, the header with
 * one figure per source, the anchor strip, then a chapter for each kind of data the professor has.
 * A chapter with nothing to show is left out, and so is its link (map 5.10).
 */
export function ProfessorView({ professor, term, dataUpdatedAt }: ProfessorViewProps) {
  const who = useMemo(() => whoIs(professor), [professor]);
  // Kept while the data is the same, so the strip keeps following the same chapters.
  const chapters = useMemo(() => chaptersOf(professor), [professor]);
  const has = (id: ChapterId) => chapters.some((chapter) => chapter.id === id);
  useDocumentTitle(who.heading);
  return (
    <>
      <ProfessorHead />
      <PageOfflineStrip showing="ratings and reviews" dataUpdatedAt={dataUpdatedAt} />
      <ProfessorHero professor={professor} who={who} term={term} />
      {chapters.length > 0 ? (
        <AnchorStrip chapters={chapters} />
      ) : (
        <p className="max-w-[72ch] px-margin pt-7 text-body text-muted-foreground">{nothingYetSentence(who)}</p>
      )}
      <div className="pb-16">
        {has("ratings") && <RatingsChapter professor={professor} who={who} />}
        {has("taught") && <CoursesChapter professor={professor} who={who} term={term} />}
        {has("reviews") && <ReviewsChapter reviews={professor.reviews} who={who} />}
      </div>
    </>
  );
}
