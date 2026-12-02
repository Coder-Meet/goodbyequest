import { StatusMark } from "@/components/common/StatusBadge";
import { RefreshIcon } from "@/components/common/icons";
import { LoadingLine } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { CodeText } from "@/lib/codeText";
import type { FailureSentence } from "../lib/failure";
import type { ActiveFilter, FilterKey } from "../lib/searchParams";
import { COURSE_COLUMNS, REVIEWS_COLUMN } from "./columns";

/** The column heads, sticky under the page head (DESIGN-SPEC f, Courses). Phones have none. */
export function ListHead({ termLabel }: { termLabel: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        COURSE_COLUMNS,
        "type-label sticky z-[12] min-h-8 items-center border-b border-border bg-background max-tablet:hidden",
        // Offline, the page's strip sticks under the head too (one line or two), and the column
        // heads go below it: PageOfflineStrip publishes its height as --offline-strip.
        "top-[calc(theme(spacing.page-head)+var(--offline-strip,0px))]",
      )}
    >
      <span>Code</span>
      <span>Course</span>
      <span className="text-right">Liked</span>
      <span className="text-right">Easy</span>
      <span className="text-right">Useful</span>
      <span className={cn("text-right", REVIEWS_COLUMN)}>Reviews</span>
      <span className="truncate">Sections · {termLabel}</span>
    </div>
  );
}

/**
 * A state row of the list (`.state`): 12px in from the list's edges, not at the page margin, so its
 * mark hangs into the margin and Retry ends 12px from the edge, as `courses-desktop-error` draws it.
 */
const STATE_ROW = "flex min-h-10 items-center gap-3 border-b border-border px-3 py-2";

/** Title and description widths, so the still rows read as text and not as a pattern. */
const TITLE_WIDTHS = ["w-[42%]", "w-[56%]", "w-[48%]", "w-[37%]", "w-[52%]", "w-[45%]"] as const;
const DESCRIPTION_WIDTHS = ["w-[74%]", "w-[83%]", "w-[90%]", "w-[68%]", "w-[86%]", "w-[79%]"] as const;
const SECTIONS_WIDTHS = ["w-1/2", "w-3/5", "w-2/3", "w-3/4", "w-3/5", "w-2/3"] as const;

/**
 * The first search on its way (DESIGN-SPEC m.6): a state row with the stepper and its words, then six
 * still course rows with bars where the code, title, description, ratings, reviews and sections sit;
 * phones draw the code and the title only, as `courses-mobile-loading` does.
 */
export function ListLoading() {
  return (
    <>
      <LoadingLine className={STATE_ROW}>Loading courses…</LoadingLine>
      <div aria-hidden="true">
        {TITLE_WIDTHS.map((titleWidth, row) => (
          <div key={titleWidth} className={cn(COURSE_COLUMNS, "min-h-[60px] items-center border-b border-border bg-card py-2 max-tablet:min-h-16")}>
            <Skeleton className="w-14 self-start max-tablet:w-16" />
            <span className="grid gap-2 max-tablet:col-span-2 max-tablet:row-start-2">
              <Skeleton className={titleWidth} />
              <Skeleton className={cn(DESCRIPTION_WIDTHS[row], "max-tablet:hidden")} />
            </span>
            <Skeleton className="w-6 justify-self-end max-tablet:hidden" />
            <Skeleton className="w-6 justify-self-end max-tablet:hidden" />
            <Skeleton className="w-6 justify-self-end max-tablet:hidden" />
            <Skeleton className={cn("w-9 justify-self-end", REVIEWS_COLUMN)} />
            <Skeleton className={cn(SECTIONS_WIDTHS[row], "max-tablet:hidden")} />
          </div>
        ))}
      </div>
    </>
  );
}

/** A failure said in a sentence, its time set in mono. */
function Failure({ sentence }: { sentence: FailureSentence }) {
  return <CodeText text={sentence.text} codes={[sentence.time]} />;
}

/**
 * The search did not answer and there is nothing to show (CO-17; DESIGN-SPEC m.6): what happened, when,
 * that the search is kept, and Retry. Never "No courses found." in its place.
 */
export function ListError({ sentence, onRetry }: { sentence: FailureSentence; onRetry: () => void }) {
  return (
    <div role="alert" className={cn(STATE_ROW, "text-ui")}>
      <StatusMark tone="full" />
      <p className="min-w-0 flex-1">
        <Failure sentence={sentence} />
      </p>
      <Button variant="secondary" size="sm" onClick={onRetry} className="ml-auto">
        <RefreshIcon />
        Retry
      </Button>
    </div>
  );
}

/** A later page did not load (CO-15; `.foot-err`): the courses above stay, and nothing is tried again until Retry. */
export function MoreError({ sentence, onRetry }: { sentence: FailureSentence; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-margin py-2.5 text-ui">
      <StatusMark tone="full" />
      <p>
        <Failure sentence={sentence} />
      </p>
      <Button variant="link" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

export interface NoResultsProps {
  /** "Nothing matches “cs 999” with Humanities and a 4.0+ rating." */
  sentence: string;
  filters: readonly ActiveFilter[];
  onRemove: (key: FilterKey) => void;
  onClearAll: () => void;
}

/**
 * The search answered with nothing (CO-16; `states-empty-courses`): "No courses found.", why in one
 * sentence, and a way to take each filter off.
 */
export function NoResults({ sentence, filters, onRemove, onClearAll }: NoResultsProps) {
  return (
    <div className="grid justify-items-start gap-2 px-margin pb-8 pt-5">
      <p className="text-title-3 font-semibold">No courses found.</p>
      <p className="max-w-[64ch] text-dense text-muted-foreground">{sentence}</p>
      {filters.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          {filters.map((filter) => (
            <Button key={filter.key} variant="link" onClick={() => onRemove(filter.key)}>
              Remove {filter.short}
            </Button>
          ))}
          {filters.length > 1 && (
            <Button variant="link" onClick={onClearAll}>
              Clear all
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
