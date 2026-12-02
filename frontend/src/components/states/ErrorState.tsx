import type { ReactNode } from "react";
import { StatusMark } from "@/components/common/StatusBadge";
import { ChevronDownIcon, RefreshIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { CodeText } from "@/lib/codeText";

export interface ErrorStateProps {
  /** What happened, what still works, and when: "Couldn't refresh seats. Showing seats from 15:22." */
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  /** While a retry is running. */
  retrying?: boolean;
  className?: string;
}

/**
 * An error in place of the thing that failed (DESIGN-SPEC e, Error state): a Full mark, the sentence,
 * and Retry with its refresh icon. Never the empty state in its place. Announced when it appears.
 */
export function ErrorState({ message, onRetry, retryLabel = "Retry", retrying = false, className }: ErrorStateProps) {
  return (
    <div role="alert" className={cn("flex min-h-10 items-center gap-3 border-b border-border px-3 py-2 text-ui text-foreground", className)}>
      <StatusMark tone="full" />
      <p className="min-w-0 flex-1">
        <CodeText text={message} />
      </p>
      {onRetry !== undefined && (
        <Button variant="secondary" size="sm" onClick={onRetry} pending={retrying} className="ml-auto">
          {/* "↻ Retry" as the design draws it; while it runs, the stepper takes the icon's place. */}
          {!retrying && <RefreshIcon />}
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

export interface ErrorPanelProps {
  /** "Courses didn't load." */
  title: string;
  /** What still works: "Nothing you saved is affected, and the menu, your schedule and your chats still work." */
  children: ReactNode;
  /** The ways on: "Try again", "Go back". The first is the primary. */
  actions?: ReactNode;
  /** The raw error, folded away under "Error details". */
  details?: string;
  className?: string;
}

/**
 * A page that broke (DESIGN-SPEC e, Error state): 720px at most, the card ground opened by a 2px ink
 * rule, a Full mark and the title, what still works, the actions, and the error's details folded.
 */
export function ErrorPanel({ title, children, actions, details, className }: ErrorPanelProps) {
  return (
    <section role="alert" className={cn("grid max-w-[720px] gap-3.5 border-t-2 border-t-ink bg-card px-5 pb-5 pt-[18px]", className)}>
      <h2 className="flex items-center gap-2.5 text-title-3 font-semibold">
        <StatusMark tone="full" />
        {/* One flex item, with any code in the title set in mono (spec d.1): "CS 135 didn't load." */}
        <span>
          <CodeText text={title} />
        </span>
      </h2>
      <div className="max-w-[64ch] text-body">{children}</div>
      {actions !== undefined && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      {details !== undefined && (
        <details className="group border-t border-border pt-2.5">
          <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-dense font-medium max-tablet:min-h-11 [&::-webkit-details-marker]:hidden">
            <ChevronDownIcon size={16} className="transition-transform duration-base ease-settle group-open:rotate-180" />
            Error details
          </summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre bg-muted px-3 py-2.5 font-mono text-small">{details}</pre>
        </details>
      )}
    </section>
  );
}
