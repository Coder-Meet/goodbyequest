import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { useDocumentTitle } from "@/app/useDocumentTitle";
import { ArrowLeftIcon } from "@/components/common/icons";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingLine } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackTo } from "@/shell/useBackTo";
import { ProfessorHead } from "./ProfessorHead";

/** Widths of the still facts, so they read as text and not as a pattern. */
const STILL_FACTS = [
  ["w-[54px]", "w-[90px]"],
  ["w-[72px]", "w-[120px]"],
  ["w-[84px]", "w-[140px]"],
] as const;

/**
 * The page while the professor loads (PR-01; map 5.10): the head stays usable, the header holds still
 * bars where the name and facts will be, and the line says what is loading.
 */
export function ProfessorLoading() {
  return (
    <div aria-busy="true">
      <ProfessorHead />
      <div className="pf-hero">
        <div className="pf-hero__txt">
          <h1 className="pf-hero__h">
            <span className="text-small font-medium text-muted-foreground">Professor</span>
            {/* A heading holds only phrasing content, so the name's still bar is a span. */}
            <span aria-hidden="true" className="skeleton-pulse block h-14 w-[min(420px,80%)] bg-muted" />
          </h1>
          <div aria-hidden="true" className="pf-facts">
            {STILL_FACTS.map(([key, value]) => (
              <div key={key} className="grid gap-1.5">
                <Skeleton className={key} />
                <Skeleton className={value} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <LoadingLine className="min-h-11 px-margin">Loading professor…</LoadingLine>
    </div>
  );
}

/** "Go back": one entry back inside the app, or Courses when the page was opened from a link (PR-03). */
function GoBack({ variant }: { variant: "secondary" | "link" }) {
  const back = useBackTo(routes.courses());
  return (
    <Button variant={variant} onClick={back}>
      {variant === "secondary" && <ArrowLeftIcon />}
      Go back
    </Button>
  );
}

/**
 * No professor at this address (PR-01, PR-02): a 404 from the server, or an id that is not a number,
 * which is never sent. Says what that means, and offers the way back and the course search.
 */
export function ProfessorNotFound() {
  useDocumentTitle("Professor not found");
  return (
    <>
      <ProfessorHead />
      <div className="pf-miss">
        <p className="type-label">404</p>
        <h1 className="type-display text-display-l">Professor not found.</h1>
        <p className="text-body text-muted-foreground">There is no professor at this address. The link may be old, or the number in it may be wrong.</p>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-2">
          <GoBack variant="secondary" />
          <Button asChild variant="link">
            <Link to={routes.courses()}>Search courses</Link>
          </Button>
        </p>
      </div>
    </>
  );
}

interface ProfessorFailedProps {
  /** What went wrong, as `userMessage` words it: "Request timed out. Please try again." */
  message: string;
  onRetry: () => void;
  retrying: boolean;
}

/** The professor could not be loaded for another reason: a timeout, the network, the server (PR-01; map 5.10). */
export function ProfessorFailed({ message, onRetry, retrying }: ProfessorFailedProps) {
  return (
    <>
      <ProfessorHead />
      <div className="pf-miss">
        <h1 className="font-display text-title-1 max-tablet:text-[1.75rem] max-tablet:leading-[1.875rem]">Couldn’t load this professor.</h1>
        <ErrorState message={message} onRetry={onRetry} retrying={retrying} className="w-full border-t px-0" />
        <p className="pt-2">
          <GoBack variant="link" />
        </p>
      </div>
    </>
  );
}
