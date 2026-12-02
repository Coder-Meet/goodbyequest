import { RowCode, RuledCell, RuledHead, RuledHeadCell, RuledRow, RuledTable } from "@/components/common/RuledTable";
import type { Course } from "@/domain/course";
import { CourseCodeLink, RATING_KINDS, RATING_LABELS, RatingBadge } from "@/features/course-kit";
import { countWord } from "../lib/words";
import { useCoursesBack } from "../useCoursesBack";
import { Chapter } from "./Chapter";

/** The backend sends at most this many: fewer means they are all the subject's other courses. */
const RELATED_LIMIT = 8;

function moreCoursesNote(subject: string, count: number): string {
  if (count >= RELATED_LIMIT) return `The first ${countWord(count)} in the ${subject} subject, not a recommendation.`;
  if (count === 1) return `The only other ${subject} course in the catalogue, not a recommendation.`;
  return `The other ${countWord(count)} ${subject} courses in the catalogue, not a recommendation.`;
}

export interface MoreCoursesChapterProps {
  subject: string;
  courses: readonly Course[];
}

/**
 * Other courses in the subject (CD-23, CD-24). The backend sends the first courses of the subject by
 * code, not courses picked as similar, so the chapter is named and noted for what it is. A whole row
 * opens its course.
 */
export function MoreCoursesChapter({ subject, courses }: MoreCoursesChapterProps) {
  // Each course opened from here remembers the run it belongs to, so "Courses" can go back past it.
  const { nextCourse } = useCoursesBack();
  return (
    <Chapter id="more" title={`More ${subject} courses`} note={<p>{moreCoursesNote(subject, courses.length)}</p>}>
      <RuledTable label={`More ${subject} courses`} columns="var(--cd-cols)" className="cd-more">
        <RuledHead>
          <RuledHeadCell>Code</RuledHeadCell>
          <RuledHeadCell>Course</RuledHeadCell>
          {RATING_KINDS.map((kind) => (
            <RuledHeadCell key={kind} className="text-right">
              {RATING_LABELS[kind]}
            </RuledHeadCell>
          ))}
        </RuledHead>
        {courses.map((course) => (
          <RuledRow key={course.id} interactive>
            <RuledCell>
              <CourseCodeLink courseId={course.id} state={nextCourse} className="cd-more__link">
                <RowCode>{course.id}</RowCode>
              </CourseCodeLink>
            </RuledCell>
            <RuledCell className="truncate">{course.title ?? "No title in the catalogue"}</RuledCell>
            {RATING_KINDS.map((kind) => (
              <RuledCell key={kind} className="text-right">
                <RatingBadge kind={kind} value={course.ratings[kind]} />
              </RuledCell>
            ))}
          </RuledRow>
        ))}
      </RuledTable>
    </Chapter>
  );
}
