import * as React from "react";
import * as ProgressPrimitive from "@radix-ui/react-progress";
import { cn } from "@/lib/cn";

/** Ink for a plain amount (AI usage); the status mark colours for seats and caution. */
export type ProgressTone = "neutral" | "open" | "nearlyFull" | "full";

const TONE: Record<ProgressTone, string> = {
  neutral: "bg-foreground",
  open: "bg-success-mark",
  nearlyFull: "bg-warning-mark",
  full: "bg-destructive-mark",
};

/**
 * A progress bar with its value announced (role="progressbar"): a 4px bar on the hairline colour,
 * filled flat. Give it an accessible name with `aria-label`. For a seat count's decorative meter
 * use `Meter`.
 */
const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root> & { tone?: ProgressTone }
>(({ className, value, max = 100, tone = "neutral", ...props }, ref) => {
  const share = Math.min(1, Math.max(0, (value ?? 0) / max));
  return (
    <ProgressPrimitive.Root
      ref={ref}
      value={value}
      max={max}
      className={cn("relative h-1 w-full overflow-hidden bg-border", className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className={cn("h-full origin-left transition-transform duration-panel ease-travel", TONE[tone])}
        style={{ transform: `scaleX(${share})` }}
      />
    </ProgressPrimitive.Root>
  );
});
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
