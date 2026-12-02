import { cn } from "@/lib/cn";

export type UsageMeterTone = "ink" | "caution" | "reached";

const FILL: Record<UsageMeterTone, string> = {
  ink: "bg-foreground",
  caution: "bg-warning-mark",
  reached: "bg-destructive-mark",
};

const SIZE = {
  /** The AI budget: 200 × 6 (140 on phones). */
  budget: "h-1.5 w-[200px] max-tablet:w-[140px]",
  /** A count beside its number: 160 × 4 (64 on phones). */
  count: "h-1 w-40 max-tablet:ml-2.5 max-tablet:w-16",
} as const;

interface UsageMeterProps {
  /** How full, from 0 to 1. */
  share: number;
  tone: UsageMeterTone;
  size: keyof typeof SIZE;
}

/**
 * The Settings meter (prototype `.sg-meter`): the system's wide meter with an ink end cap, and at
 * least 2px of fill once anything is used, so a budget spent by a fraction of a cent still shows.
 * Decorative: the figures beside it say the same.
 */
export function UsageMeter({ share, tone, size }: UsageMeterProps) {
  const filled = Math.min(1, Math.max(0, share));
  return (
    <span aria-hidden="true" className={cn("relative ml-4 inline-block shrink-0 overflow-hidden bg-border align-middle", SIZE[size])}>
      <span
        data-fill={tone}
        className={cn(
          "absolute inset-y-0 left-0 shadow-[inset_-2px_0_0_hsl(var(--foreground))] transition-[width] duration-panel ease-travel",
          filled > 0 && "min-w-0.5",
          FILL[tone],
        )}
        style={{ width: `${filled * 100}%` }}
      />
    </span>
  );
}
