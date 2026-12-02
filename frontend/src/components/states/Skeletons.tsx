import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { LoadingLine } from "./Stepper";

/** Widths for the middle bar, so a column of rows reads as text and not as a pattern. */
const MIDDLE_WIDTHS = ["w-[46%]", "w-[38%]", "w-[52%]", "w-[30%]", "w-[44%]", "w-[36%]"] as const;

/** The ruled rows alone: a code, a line of text and a figure per row, as 10px bars. */
function SkeletonRowList({ rows }: { rows: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="grid h-10 grid-cols-[64px_minmax(0,1fr)_32px] items-center gap-8 border-b border-border px-3">
          <Skeleton className="w-16" />
          <Skeleton className={MIDDLE_WIDTHS[row % MIDDLE_WIDTHS.length]} />
          <Skeleton className="w-8" />
        </div>
      ))}
    </div>
  );
}

/**
 * Still ruled rows with 10px bars where the content will be (DESIGN-SPEC e, Skeleton), opened by the
 * 2px ink rule like the table they stand for, and named: the label says what is loading.
 */
export function SkeletonRows({ rows = 3, label, className }: { rows?: number; label: string; className?: string }) {
  return (
    <div className={cn("border-t-2 border-t-ink bg-card", className)}>
      <SkeletonRowList rows={rows} />
      <LoadingLine className="min-h-10 border-b border-border px-3">{label}</LoadingLine>
    </div>
  );
}

/**
 * A page that is still loading (DESIGN-SPEC f, States; `states.html#loader`): the head's bar, then
 * the sentence, then the ruled rows it is waiting for. 1100px at most, margins included.
 */
export function PageSkeleton({ label, rows = 6, className }: { label: string; rows?: number; className?: string }) {
  return (
    <div className={cn("grid content-start", className)}>
      <div aria-hidden="true" className="flex h-page-head items-center border-b border-border px-margin">
        <Skeleton className="h-4 w-[150px]" />
      </div>
      <div className="grid max-w-[1100px] gap-4 px-margin pb-16 pt-8">
        <LoadingLine className="min-h-8 text-body text-foreground">{label}</LoadingLine>
        <div className="border-t-2 border-t-ink bg-card">
          <SkeletonRowList rows={rows} />
        </div>
      </div>
    </div>
  );
}
