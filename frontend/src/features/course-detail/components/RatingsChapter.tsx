import type { Course } from "@/domain/course";
import { RATING_KINDS, RatingBar } from "@/features/course-kit";
import { plural } from "@/lib/format";
import { Chapter } from "./Chapter";

/** Under this many reviews the ratings are a hint, not a verdict, and the note says so. */
const FEW_REVIEWS = 10;

function ratingsNote(reviewCount: number): string {
  const source = reviewCount > 0 ? `From ${plural(reviewCount, "UW Flow review")}.` : "From UW Flow.";
  const hint = reviewCount > 0 && reviewCount < FEW_REVIEWS ? " Few reviews, so read them as a hint." : "";
  return `${source} Each is out of 5; the word says where it sits.${hint}`;
}

/**
 * Liked, Easy and Useful (CD-06, CD-07; DESIGN-SPEC f, Course): an ink bar to value/5, the number,
 * and a word for where it sits. Seats stay the page's only traffic-light scale. Shown only when the
 * course has at least one rating.
 */
export function RatingsChapter({ course }: { course: Course }) {
  return (
    <Chapter id="ratings" title="Ratings" note={<p>{ratingsNote(course.reviewCount)}</p>}>
      <div className="cd-bars">
        {RATING_KINDS.map((kind) => (
          <RatingBar key={kind} kind={kind} value={course.ratings[kind]} />
        ))}
      </div>
    </Chapter>
  );
}
