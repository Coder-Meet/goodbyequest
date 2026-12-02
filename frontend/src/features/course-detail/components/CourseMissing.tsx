import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { useDocumentTitle } from "@/app/useDocumentTitle";
import { ArrowLeftIcon } from "@/components/common/icons";
import { ErrorState } from "@/components/states/ErrorState";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/lib/codeText";
import { CourseHead } from "./CourseHead";

/**
 * No course has this code (CD-03, CD-26; DESIGN-SPEC m.7): what that means, the way back to Courses,
 * and the advisor. `code` is null when the address names no code at all.
 */
export function CourseNotFound({ code }: { code: string | null }) {
  // The route names the tab after the code in the address, which names no course here.
  useDocumentTitle("Course not found");
  const explanation =
    code === null
      ? "There is no course at this address. The link may be old, or mistyped."
      : `There is no course called ${code} in UW’s catalogue. The link may be old, or the code in it may be mistyped.`;
  return (
    <>
      <CourseHead code={code} />
      <div className="cd-miss">
        <p className="type-label">404</p>
        <h1 className="type-display text-display-l">Course not found.</h1>
        <p className="text-body text-muted-foreground">
          <CodeText text={explanation} />
        </p>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-2">
          <Button asChild variant="secondary">
            <Link to={routes.courses()}>
              <ArrowLeftIcon />
              Back to courses
            </Link>
          </Button>
          <Button asChild variant="link">
            <Link to={routes.chat()}>Ask the advisor</Link>
          </Button>
        </p>
      </div>
    </>
  );
}

export interface CourseFailedProps {
  code: string;
  /** What happened and when, in the page's words. */
  message: string;
  onRetry: () => void;
  retrying: boolean;
}

/**
 * The course page could not be loaded for another reason: a timeout, the network, the server (CD-04;
 * DESIGN-SPEC m.7). Says what happened and when, that nothing the student saved is affected, and
 * offers Retry and the way back.
 */
export function CourseFailed({ code, message, onRetry, retrying }: CourseFailedProps) {
  return (
    <>
      <CourseHead code={code} />
      <div className="cd-miss">
        <h1 className="font-display text-title-1 max-tablet:text-[1.75rem]">Couldn’t load {code}.</h1>
        <ErrorState message={message} onRetry={onRetry} retrying={retrying} className="w-full border-t px-0" />
        <p className="pt-2">
          <Button asChild variant="link">
            <Link to={routes.courses()}>Back to courses</Link>
          </Button>
        </p>
      </div>
    </>
  );
}
