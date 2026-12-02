import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface EmptyStateProps {
  /** One sentence, stated: "Your watchlist is empty." */
  title: string;
  /** What to do about it, in a sentence or two. */
  children?: ReactNode;
  /** One action, at most. */
  action?: ReactNode;
  /**
   * The structure the content will fill, shown faded behind the words (the ruled week, one ghost
   * watchlist row at 45%). Decorative.
   */
  ghost?: ReactNode;
  className?: string;
}

/**
 * Nothing here yet (DESIGN-SPEC e, Empty state): the structure itself, one sentence, one action. No
 * pen, no illustration. Never in place of an error: a failed load is an `ErrorState`.
 */
export function EmptyState({ title, children, action, ghost, className }: EmptyStateProps) {
  return (
    <div className={cn("grid gap-0", className)}>
      {ghost !== undefined && (
        <div aria-hidden="true" className="pointer-events-none select-none opacity-45">
          {ghost}
        </div>
      )}
      <div className="grid justify-items-start gap-2 px-4 py-5">
        <p className="text-title-3 font-semibold">{title}</p>
        {children !== undefined && <div className="max-w-[60ch] text-dense text-muted-foreground">{children}</div>}
        {action !== undefined && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">{action}</div>}
      </div>
    </div>
  );
}
