import { Link } from "react-router-dom";
import { type Term, useTerms } from "@/api";
import { routes } from "@/app/routes";
import { linkClassName } from "@/components/common/Links";
import { StatusMark } from "@/components/common/StatusBadge";
import { ChatIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { CodeText } from "@/lib/codeText";

/** What else the student can do: there may be other terms to look in, or there are none yet. */
function otherTermsSentence(term: Term, others: readonly Term[]): string {
  if (others.length === 0) return `${term.label} is the only term here for now, so there is no other term to check yet.`;
  return `To check ${others.map((other) => other.label).join(" or ")}, switch the term.`;
}

/**
 * The course has no sections in the selected term (CD-10; DESIGN-SPEC m.4). The backend returns an
 * empty list for such a course; a failed request never lands here. Names the term by its label.
 */
export function NotOfferedBanner({ courseId, term }: { courseId: string; term: Term }) {
  const others = (useTerms().data?.terms ?? []).filter((candidate) => candidate.code !== term.code);
  return (
    <section aria-labelledby="not-offered-heading" className="cd-noff">
      <StatusMark tone="unknown" />
      <h2 id="not-offered-heading" className="text-title-3">
        Not offered in {term.label}
      </h2>
      <p className="cd-noff__text text-ui text-muted-foreground">
        <CodeText text={`UW hasn’t posted any ${courseId} sections for ${term.label}, so there is nothing to add to a schedule or watch. `} />
        {otherTermsSentence(term, others)}
      </p>
      <div className="cd-noff__acts">
        <Button asChild variant="secondary" size="sm">
          <Link to={routes.chat()}>
            <ChatIcon />
            Ask when it last ran
          </Link>
        </Button>
        <Link to={{ pathname: routes.courses(), search: "?offered=1" }} className={cn("inline-flex min-h-11 items-center tablet:min-h-0", linkClassName)}>
          Courses offered in {term.label}
        </Link>
      </div>
    </section>
  );
}
