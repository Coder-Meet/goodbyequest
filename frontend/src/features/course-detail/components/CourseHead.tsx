import type { MouseEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { ArrowLeftIcon } from "@/components/common/icons";
import { useCoursesBack } from "../useCoursesBack";

/** A plain left click, which the page handles itself; anything else (a new tab, a download) is the browser's. */
const isPlainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export interface CourseHeadProps {
  /** The course code, from the response or, until it arrives, from the address. Null when the address names none. */
  code: string | null;
  /** At the right on wide screens: the seats' age and Refresh. */
  actions?: ReactNode;
}

/**
 * The course page's head (CD-05; DESIGN-SPEC f, Course): "Courses" back, the code as a crumb, and the
 * page's own actions. "Courses" goes back to the explorer as the student left it when they came from
 * inside the app (see `useCoursesBack`), and opens it otherwise. It stays a real link to the
 * explorer, so it can be opened in a new tab.
 */
export function CourseHead({ code, actions }: CourseHeadProps) {
  const { back } = useCoursesBack();
  const onBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    back();
  };
  return (
    // The page head's own look (DESIGN-SPEC d.3), as `PageHeader` draws it; this head has no title of its own.
    <div className="sticky top-0 z-[15] flex min-h-page-head items-center justify-between gap-4 border-b border-border bg-background px-margin max-tablet:static max-tablet:flex-wrap max-tablet:min-h-0 max-tablet:gap-y-1 max-tablet:py-1">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-3">
        <Link
          to={routes.courses()}
          onClick={onBack}
          className="inline-flex min-h-10 items-center gap-1.5 font-medium transition-colors duration-fast ui-hover:text-link max-tablet:min-h-11"
        >
          <ArrowLeftIcon size={16} />
          Courses
        </Link>
        {code !== null && (
          <span aria-current="page" className="font-mono text-data text-subtle max-tablet:hidden">
            {code}
          </span>
        )}
      </nav>
      {actions}
    </div>
  );
}
