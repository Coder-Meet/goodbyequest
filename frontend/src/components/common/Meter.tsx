import { cn } from "@/lib/cn";
import type { StatusTone } from "./StatusBadge";

const FILL: Record<StatusTone | "ink", string> = {
  open: "bg-success-mark",
  nearlyFull: "bg-warning-mark",
  full: "bg-destructive-mark",
  unknown: "bg-transparent",
  ink: "bg-foreground",
};

export interface MeterProps {
  /** How full, from 0 to 1. Over 1 (127 of 125) draws full. */
  value: number;
  /** A seat state, or `ink` for a plain amount (AI usage). */
  tone: StatusTone | "ink";
  /** 48px under a seat count; `wide` is the 160px usage meter. */
  width?: "seat" | "wide";
  className?: string;
}

/**
 * A 4px bar on the hairline colour (DESIGN-SPEC e, Seat meter). A full seat meter ends in a 2px ink
 * cap. Decorative: the number next to it says the same, so it is hidden from assistive tech. Use
 * `Progress` when the bar itself must be announced.
 */
export function Meter({ value, tone, width = "seat", className }: MeterProps) {
  const share = Math.min(1, Math.max(0, value));
  return (
    <span
      aria-hidden="true"
      className={cn("relative block h-1 overflow-hidden bg-border", width === "seat" ? "w-12" : "w-40", className)}
    >
      <span
        className={cn(
          "absolute inset-y-0 left-0 transition-[width] duration-panel ease-travel",
          FILL[tone],
          tone === "full" && "shadow-[inset_-2px_0_0_hsl(var(--foreground))]",
        )}
        style={{ width: `${tone === "full" ? 100 : share * 100}%` }}
      />
    </span>
  );
}
