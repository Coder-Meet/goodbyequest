import * as React from "react";
import * as SwitchPrimitives from "@radix-ui/react-switch";
import { cn } from "@/lib/cn";

/** One of the two written words; the chosen one is inverted in ink. */
const word = cn(
  "inline-flex min-w-11 items-center justify-center px-3 text-muted-foreground transition-colors duration-fast",
  "group-disabled:bg-transparent group-disabled:text-subtle",
);

/**
 * An on/off control, written rather than drawn (DESIGN-SPEC e, Switch): a 32px segmented pair,
 * "Off" and "On", the chosen word inverted in ink. It keeps role="switch" and aria-checked, so give
 * it a name with aria-label or a <label>. For a choice of two or three named options, use
 * `SegmentedControl` instead.
 */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root> & { offLabel?: string; onLabel?: string }
>(({ className, offLabel = "Off", onLabel = "On", ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      "group inline-flex h-8 shrink-0 cursor-pointer items-stretch overflow-hidden rounded border border-input bg-card text-dense font-medium max-tablet:h-11",
      "disabled:cursor-not-allowed disabled:border-transparent disabled:bg-muted disabled:text-subtle",
      className,
    )}
    {...props}
    ref={ref}
  >
    <span aria-hidden="true" className={cn(word, "group-data-[state=unchecked]:bg-ink group-data-[state=unchecked]:text-ink-foreground")}>
      {offLabel}
    </span>
    <span aria-hidden="true" className={cn(word, "border-l border-border group-data-[state=checked]:bg-ink group-data-[state=checked]:text-ink-foreground")}>
      {onLabel}
    </span>
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
