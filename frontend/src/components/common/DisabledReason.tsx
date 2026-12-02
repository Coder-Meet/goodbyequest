import { Children, cloneElement, isValidElement, type ReactElement, useId } from "react";
import { cn } from "@/lib/cn";

/**
 * A disabled control with its reason printed beside it (DESIGN-SPEC e: "Disabled: ... and its
 * reason printed beside it"): "Apply P1 · Already applied", "Export (.ics) · No courses to export".
 * The control is described by the reason, so a screen reader hears why.
 */
export function DisabledReason({
  reason,
  children,
  className,
}: {
  reason: string;
  children: ReactElement<{ "aria-describedby"?: string }>;
  className?: string;
}) {
  const id = useId();
  const control = Children.only(children);
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-2.5 gap-y-1", className)}>
      {isValidElement(control) ? cloneElement(control, { "aria-describedby": id }) : control}
      <span id={id} className="text-small text-muted-foreground">
        {reason}
      </span>
    </span>
  );
}
