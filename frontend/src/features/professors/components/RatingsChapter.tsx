import { type ReactNode, useId } from "react";
import type { Professor } from "@/domain/professor";
import { RatingLevel } from "@/features/course-kit";
import { plural } from "@/lib/format";
import { missingSourceSentence, ratingsNote, type Who } from "../lib/copy";
import { formatPercent, PROFESSOR_RATING_LABELS, type ProfessorRatingKind, readDifficulty, readProfessorRating } from "../lib/ratings";
import { hasRmpRatings, hasUwFlowRatings, type RatingSource, UW_FLOW_KINDS } from "../lib/summary";
import { Chapter } from "./Chapter";

/** An ink bar filled to `share` (0 to 1). The number and the word beside it say what it draws. */
function Bar({ share }: { share: number }) {
  return (
    <span aria-hidden="true" className="pf-bar">
      <i style={{ width: `${Math.min(Math.max(share, 0), 1) * 100}%` }} />
    </span>
  );
}

/** A figure out of 5 as a bar: the name, the bar, the number, then its level as slots and a word. */
function RatingRow({ kind, value }: { kind: ProfessorRatingKind; value: number | null }) {
  const reading = readProfessorRating(kind, value);
  if (reading === null) return null;
  return (
    <div className="pf-bar-row">
      <span className="font-medium">{PROFESSOR_RATING_LABELS[kind]}</span>
      <Bar share={reading.value / 5} />
      <b className="text-right font-mono text-data font-medium tabular">{reading.text}</b>
      <RatingLevel reading={reading} />
    </div>
  );
}

/**
 * Difficulty as a position between "Easier" and "Harder" (PR-06), never a fill: a higher number is
 * not a better one. Read out as one sentence.
 */
function DifficultyRow({ value }: { value: number | null }) {
  const reading = readDifficulty(value);
  if (reading === null) return null;
  return (
    <div className="pf-bar-row pf-diff">
      <span className="font-medium">Difficulty</span>
      <span role="img" aria-label={`Difficulty ${reading.text} out of 5, where higher is harder`} className="pf-scale">
        <i style={{ left: `calc(${Math.min(reading.value, 5) / 5} * 100% - 2px)` }} />
        <span aria-hidden="true" className="pf-scale__ends text-small text-subtle">
          <span>Easier</span>
          <span>Harder</span>
        </span>
      </span>
      <b aria-hidden="true" className="text-right font-mono text-data font-medium tabular">
        {reading.text}
      </b>
      <span className="text-dense text-muted-foreground">{reading.word}</span>
    </div>
  );
}

/** "Would take again", shown only when RateMyProfessors knows it (PR-05, PR-06: its -1 for unknown is never printed). */
function TakeAgainRow({ percent }: { percent: number | null }) {
  if (percent === null) return null;
  return (
    <div className="pf-bar-row">
      <span className="font-medium">Take again</span>
      <Bar share={percent / 100} />
      <b className="text-right font-mono text-data font-medium tabular">{formatPercent(percent)}</b>
      <span className="text-dense text-muted-foreground">would take it again</span>
    </div>
  );
}

/** One source's block: its name and how many ratings it has (PR-04), then its rows. */
function SourceBlock({ source, count, children }: { source: RatingSource; count: number | null; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="pf-src">
      <h3 id={headingId} className="text-title-3">
        {source}
        {count !== null && count > 0 && (
          <>
            {/* A space for the accessible name ("UW Flow 21 ratings"); the flex gap draws the visible one. */}{" "}
            <span className="text-small font-medium text-muted-foreground tabular">{plural(count, "rating")}</span>
          </>
        )}
      </h3>
      <div className="grid gap-1">{children}</div>
    </section>
  );
}

/** A source with no ratings for this professor: its name and a sentence, so the gap is never blank. */
function MissingSource({ source, who }: { source: RatingSource; who: Who }) {
  return (
    <div className="pf-src pf-src--none">
      <h3 className="text-title-3">{source}</h3>
      <p className="text-small text-muted-foreground">{missingSourceSentence(source, who)}</p>
    </div>
  );
}

/**
 * The ratings per source (PR-05, PR-06): UW Flow's Liked, Clear and Engaging, and RateMyProfessors'
 * rating, difficulty and "would take again", each with a word for where it sits. Drawn when at least
 * one source has ratings; the other says it has none.
 */
export function RatingsChapter({ professor, who }: { professor: Professor; who: Who }) {
  const hasUwFlow = hasUwFlowRatings(professor);
  const hasRmp = hasRmpRatings(professor);
  return (
    <Chapter id="ratings" title="Ratings" note={ratingsNote(hasUwFlow, hasRmp)}>
      <div className="pf-srcs">
        {hasUwFlow ? (
          <SourceBlock source="UW Flow" count={professor.uwflowCount}>
            {UW_FLOW_KINDS.map((kind) => (
              <RatingRow key={kind} kind={kind} value={professor.ratings[kind]} />
            ))}
          </SourceBlock>
        ) : (
          <MissingSource source="UW Flow" who={who} />
        )}
        {hasRmp ? (
          <SourceBlock source="RateMyProfessors" count={professor.rmpRatingCount}>
            <RatingRow kind="rmpRating" value={professor.rmp.rating} />
            <DifficultyRow value={professor.rmp.difficulty} />
            <TakeAgainRow percent={professor.rmp.wouldTakeAgainPercent} />
          </SourceBlock>
        ) : (
          <MissingSource source="RateMyProfessors" who={who} />
        )}
      </div>
    </Chapter>
  );
}
