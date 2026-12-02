import { useId, useState } from "react";
import type { CourseReview, ReviewScore } from "@/domain/reviews";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { Chapter } from "./Chapter";

/** Reviews shown before "Show all" (CD-21). */
const REVIEWS_SHOWN = 6;

const Figure = ({ value }: { value: number }) => <span className="font-mono tabular">{value}</span>;

function Score({ name, score }: { name: string; score: ReviewScore }) {
  return (
    <span>
      {name} <Figure value={score.value} />/{score.outOf}
    </span>
  );
}

/**
 * One review (CD-21, CD-22): who taught it, whether the student liked the course in words, the
 * student's own Easy and Useful scores on their real 0 to 4 scale, the date, the course comment and
 * the comment on the professor. Only what the review has is printed.
 */
function Review({ review }: { review: CourseReview }) {
  return (
    <article className="cd-review">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-small text-muted-foreground">
        <span className="font-medium text-foreground">{review.professorName ?? "Instructor not recorded"}</span>
        {review.liked !== null && <span>{review.liked ? "Liked it" : "Didn’t like it"}</span>}
        {review.easy !== null && <Score name="Easy" score={review.easy} />}
        {review.useful !== null && <Score name="Useful" score={review.useful} />}
        {review.createdAt !== null && (
          <time dateTime={review.createdAt.toISOString()} className="text-subtle">
            {formatDate(review.createdAt, "dayMonthYear")}
          </time>
        )}
      </p>
      {review.courseComment !== null && <p className="text-body">{review.courseComment}</p>}
      {review.professorComment !== null && (
        <p className="text-small text-muted-foreground">
          <b className="font-semibold">On the professor.</b> {review.professorComment}
        </p>
      )}
    </article>
  );
}

/**
 * Students' reviews from UW Flow (CD-21, CD-22), newest first: the first six, then all of them on
 * request. The count is of the reviews the page has, not the course's total on UW Flow.
 */
export function ReviewsChapter({ reviews }: { reviews: readonly CourseReview[] }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const collapsible = reviews.length > REVIEWS_SHOWN;
  const shown = collapsible && !expanded ? reviews.slice(0, REVIEWS_SHOWN) : reviews;
  return (
    <Chapter
      id="reviews"
      title="Student reviews"
      note={<p>Easy and Useful are the reviewer’s own scores, from 0 to 4.</p>}
      aside={
        <span className="text-small text-muted-foreground">
          {collapsible && !expanded && (
            <>
              <Figure value={shown.length} /> of{" "}
            </>
          )}
          {collapsible && expanded && "All "}
          <Figure value={reviews.length} /> {collapsible ? "· from UW Flow" : "from UW Flow"}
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
            {expanded ? `Show ${REVIEWS_SHOWN} reviews` : `Show all ${reviews.length} reviews`}
          </Button>
        </p>
      )}
    </Chapter>
  );
}
