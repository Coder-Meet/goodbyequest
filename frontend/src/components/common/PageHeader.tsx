import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface PageHeaderProps {
  /** The page's name, in Bricolage at 28px (24 on phones). The page's h1. */
  title: string;
  /** 1 on a page. The component gallery's specimen sits inside a page that has its own h1, so it passes 2. */
  headingLevel?: 1 | 2;
  /** Beside the title on its baseline: the count and the term ("10,950 · Winter 2027"). */
  aside?: ReactNode;
  /** Before the title: the back link ("Back to CS 341"). */
  leading?: ReactNode;
  /** At the right: the page's own actions and status ("1 conflict", "Refresh seats"). */
  actions?: ReactNode;
  className?: string;
}

/**
 * An app page's head (DESIGN-SPEC d.3): 56px, sticky under nothing, closed by a hairline. On phones
 * it stops sticking and wraps.
 */
export function PageHeader({ title, headingLevel = 1, aside, leading, actions, className }: PageHeaderProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <header
      className={cn(
        "sticky top-0 z-[15] flex min-h-page-head items-center justify-between gap-4 border-b border-border bg-background px-margin",
        "max-tablet:static max-tablet:flex-wrap max-tablet:gap-y-1 max-tablet:py-2.5",
        className,
      )}
    >
      <div className="flex min-w-0 items-baseline gap-3">
        {leading}
        <Heading className="font-display text-page-title font-title max-tablet:text-[1.5rem]">{title}</Heading>
        {aside !== undefined && <div className="flex min-w-0 items-baseline gap-2 text-small text-muted-foreground">{aside}</div>}
      </div>
      {/* The actions keep their width; a long name beside the title gives way (truncates or wraps). */}
      {actions !== undefined && <div className="flex shrink-0 items-center gap-3">{actions}</div>}
    </header>
  );
}
