import type { MouseEvent } from "react";
import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { ArrowLeftIcon } from "@/components/common/icons";
import { useBackTo } from "@/shell/useBackTo";
import { isPlainClick } from "../lib/clicks";

/**
 * The professor page's head (PR-03; DESIGN-SPEC f, Professor): "Back", the crumb, and where the
 * figures come from. Professors have no list of their own, so "Back" returns to the page the student
 * came from inside the app, or opens Courses when the page was opened straight from a link. It stays
 * a real link to Courses, so it can be opened in a new tab.
 */
export function ProfessorHead() {
  const back = useBackTo(routes.courses());
  const onBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    back();
  };
  return (
    // The page head's own look (DESIGN-SPEC d.3), as `PageHeader` draws it; this head has no title of its own.
    <div className="sticky top-0 z-[15] flex min-h-page-head items-center justify-between gap-4 border-b border-border bg-background px-margin max-tablet:static max-tablet:py-1">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-3">
        <Link
          to={routes.courses()}
          onClick={onBack}
          className="inline-flex min-h-10 items-center gap-1.5 font-medium transition-colors duration-fast ui-hover:text-link max-tablet:min-h-11"
        >
          <ArrowLeftIcon size={16} />
          Back
        </Link>
        <span className="text-subtle max-tablet:hidden">
          Professors
        </span>
      </nav>
      <p className="text-small text-muted-foreground max-tablet:hidden">From UW Flow and RateMyProfessors</p>
    </div>
  );
}
