import { useId, useState } from "react";
import { linkClassName } from "@/components/common/Links";
import { Button } from "@/components/ui/button";
import type { ProfessorReview, ReviewScore } from "@/domain/reviews";
import { CourseCodeLink } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { formatCount, formatDate } from "@/lib/format";
import { likedWords, reviewComments, reviewsNote, type Who } from "../lib/copy";
import { Chapter } from "./Chapter";

/** Reviews shown before "Show all" (PR-08). */
const REVIEWS_SHOWN = 6;

const Figure = ({ value }: { value: number }) => <span className="font-mono tabular">{formatCount(value)}</span>;

/** "Clear 4/4": the reviewer's own score on its real 0 to 4 scale. */
function Score({ name, score }: { name: string; score: ReviewScore }) {
  return (
    <span>
      {name} <Figure value={score.value} />/{score.outOf}
    </span>
  );
}

/**
 * One review (PR-08 to PR-10): the course, linked to its page; liked or not, in words; the reviewer's
 * Clear and Engaging scores out of 4; the date; then what they said about the professor, or about the
 * course when they said nothing about the professor. Only what the review has is printed.
 */
function Review({ review }: { review: ProfessorReview }) {
  const liked = likedWords(review.liked);
  const { main, onTheCourse } = reviewComments(review);
  return (
    <article className="pf-review">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-small text-muted-foreground">
        <CourseCodeLink courseId={review.courseId} className={cn("pf-review__course text-small font-normal", linkClassName)} />
        {liked !== null && <span>{liked}</span>}
        {review.clear !== null && <Score name="Clear" score={review.clear} />}
        {review.engaging !== null && <Score name="Engaging" score={review.engaging} />}
        {review.createdAt !== null && (
          <time dateTime={review.createdAt.toISOString()} className="text-subtle">
            {formatDate(review.createdAt, "dayMonthYear")}
          </time>
        )}
      </p>
      {main !== null && <p className="text-body">{main}</p>}
      {onTheCourse !== null && (
        <p className="text-small text-muted-foreground">
          <b className="font-semibold">On the course.</b> {onTheCourse}
        </p>
      )}
    </article>
  );
}

/**
 * What students wrote on UW Flow (PR-08), newest first as the server sends them: the first six, then
 * all of them on request. The count is of the reviews the page has.
 */
export function ReviewsChapter({ reviews, who }: { reviews: readonly ProfessorReview[]; who: Who }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const collapsible = reviews.length > REVIEWS_SHOWN;
  const shown = collapsible && !expanded ? reviews.slice(0, REVIEWS_SHOWN) : reviews;
  return (
    <Chapter
      id="reviews"
      title="Student reviews"
      note={reviewsNote(who, reviews)}
      aside={
        <span className="text-small text-muted-foreground">
          {shown.length < reviews.length && (
            <>
              <Figure value={shown.length} /> of{" "}
            </>
          )}
          <Figure value={reviews.length} /> written · from UW Flow
        </span>
      }
    >
      <div id={listId}>
        {shown.map((review) => (
          <Review key={review.id} review={review} />
        ))}
      </div>
      {collapsible && (
        <p className="pt-4">
          <Button variant="secondary" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
            {expanded ? `Show ${REVIEWS_SHOWN} reviews` : `Show all ${formatCount(reviews.length)} reviews`}
          </Button>
        </p>
      )}
    </Chapter>
  );
}
