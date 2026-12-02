import { cn } from "@/lib/cn";

/**
 * Seat status, never colour alone (DESIGN-SPEC e, Status mark; checklist G-22): a 9 × 9 mark whose
 * fill is the state, and a word. Open is an outline, Nearly full is half filled, Full is solid,
 * unknown is dashed. The tones are the data layer's `SeatStatus` values.
 */
export type StatusTone = "open" | "nearlyFull" | "full" | "unknown";

const WORD: Record<StatusTone, string> = { open: "Open", nearlyFull: "Nearly full", full: "Full", unknown: "Seats N/A" };

const TEXT: Record<StatusTone, string> = {
  open: "text-success",
  nearlyFull: "text-warning",
  full: "text-destructive",
  unknown: "text-subtle",
};

const MARK: Record<StatusTone, string> = {
  open: "shadow-[inset_0_0_0_1.5px_hsl(var(--success-mark))]",
  nearlyFull:
    "shadow-[inset_0_0_0_1.5px_hsl(var(--warning-mark))] bg-[linear-gradient(to_top,hsl(var(--warning-mark))_55%,transparent_55%)]",
  full: "bg-destructive-mark",
  unknown: "outline-dashed outline-[1.5px] -outline-offset-[1.5px] outline-input",
};

/** The mark alone, for toasts, error rows and summaries that already say the word. */
export function StatusMark({ tone, className }: { tone: StatusTone; className?: string }) {
  return <span aria-hidden="true" data-tone={tone} className={cn("inline-block size-[9px] shrink-0", MARK[tone], className)} />;
}

export interface StatusBadgeProps {
  tone: StatusTone;
  /** Defaults to the state's own word: Open, Nearly full, Full, Seats N/A. */
  children?: string;
  className?: string;
}

export function StatusBadge({ tone, children, className }: StatusBadgeProps) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-dense font-medium", TEXT[tone], className)}>
      <StatusMark tone={tone} />
      {children ?? WORD[tone]}
    </span>
  );
}
