import "./course-detail.css";
import { useLayoutEffect, useRef } from "react";
import { NavigationType, useNavigationType, useParams } from "react-router-dom";
import { type Term, useCourseDetail, useFailureWhileRetrying, useSelectedTerm } from "@/api";
import { useDocumentTitle } from "@/app/useDocumentTitle";
import { CourseFailed, CourseNotFound } from "./components/CourseMissing";
import { CourseLoading } from "./components/CourseLoading";
import { CourseView } from "./CourseView";
import { courseIdFromParam } from "./lib/courseId";
import { loadFailureSentence } from "./lib/loadFailure";

/**
 * One course for the selected term (`/app/courses/:courseId`; map 2.8, DESIGN-SPEC f Course, m.4,
 * m.7). The page is keyed by course and term, so going from one course to another, or switching the
 * term, starts a fresh page: nothing it showed for the last one (an open list, live seats) carries
 * over (CD-17), and what it shows always belongs to the address (CD-18).
 */
export function Component() {
  // Decoded once by the router; decoding it again would break a code holding "%" (CD-26).
  const { courseId: param } = useParams();
  const term = useSelectedTerm();
  const courseId = courseIdFromParam(param);
  // The term gate holds every /app page until the term is resolved, so this is never null on screen.
  if (term === null) return null;
  if (courseId === null) return <CourseNotFound code={null} />;
  return <CoursePage key={`${courseId}\n${term.code}`} courseId={courseId} term={term} />;
}

function CoursePage({ courseId, term }: { courseId: string; term: Term }) {
  const root = useRef<HTMLDivElement>(null);
  const arrival = useNavigationType();
  // Opening another course from this one starts at its top, not where the last one was scrolled to.
  useLayoutEffect(() => {
    const scroller = root.current?.closest("main");
    if (arrival === NavigationType.Push && scroller) scroller.scrollTop = 0;
  }, [arrival]);
  return (
    <div ref={root}>
      <CourseContent courseId={courseId} term={term} />
    </div>
  );
}

/** The course once it has loaded; until then, the state the request is in (map 5.10). */
function CourseContent({ courseId, term }: { courseId: string; term: Term }) {
  const detail = useCourseDetail(courseId, term.code);
  const course = detail.data?.course;
  useDocumentTitle(course === undefined ? null : course.title === null ? course.id : `${course.id} ${course.title}`);

  const { failure, retrying } = useFailureWhileRetrying(detail);
  if (detail.data !== undefined) return <CourseView detail={detail.data} term={term} dataUpdatedAt={detail.dataUpdatedAt} />;
  if (failure === null) return <CourseLoading code={courseId} />;
  if (failure.kind === "not_found") return <CourseNotFound code={courseId} />;
  return (
    <CourseFailed
      code={courseId}
      message={loadFailureSentence(failure.kind, new Date(detail.errorUpdatedAt))}
      onRetry={() => void detail.refetch()}
      retrying={retrying}
    />
  );
}
