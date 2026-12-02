import type { Course } from "@/domain/course";
import { ExternalLink } from "@/components/common/Links";
import { uwflowCourseUrl } from "@/content/links";

/**
 * The calendar description and the course's UW Flow page (CD-08). There is no UW Calendar link: the
 * calendar has no address per course that stays valid from year to year, and the old one led to a
 * page that does not exist (CD-09, BUG-38).
 */
export function CourseIntro({ course }: { course: Course }) {
  return (
    <div className="cd-intro">
      {course.description === null ? (
        <p className="text-body text-muted-foreground">No description in the catalogue.</p>
      ) : (
        <p className="text-body">{course.description}</p>
      )}
      <p className="text-small">
        {/* A 44px box on phones: the anchor strip starts 8px below, so an invisible extension would reach under it. */}
        <ExternalLink href={uwflowCourseUrl(course.id)} className="max-tablet:min-h-11">{`${course.id} on UW Flow`}</ExternalLink>
      </p>
    </div>
  );
}
