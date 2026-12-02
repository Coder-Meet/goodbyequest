import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { CheckIcon } from "./icons";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: string;
}

/**
 * A checkbox (DESIGN-SPEC e, Checkbox): an 18px box with a 1px control border on the card ground;
 * checked is an ink fill with a 14px check. A native input underneath, so forms, keyboards and
 * screen readers get the real thing. The focus ring goes round the box.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(({ label, className, ...props }, ref) => (
  <label className={cn("relative inline-flex min-h-8 cursor-pointer items-center gap-2.5 text-ui max-tablet:min-h-11", className)}>
    <input ref={ref} type="checkbox" className="peer absolute size-[18px] cursor-pointer opacity-0" {...props} />
    <span
      aria-hidden="true"
      className={cn(
        "grid size-[18px] shrink-0 place-items-center rounded border border-input bg-card text-ink-foreground transition-colors duration-fast",
        "peer-checked:border-ink peer-checked:bg-ink [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100",
        "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
        "peer-disabled:border-transparent peer-disabled:bg-muted",
      )}
    >
      <CheckIcon size={16} className="size-3.5" />
    </span>
    <span className="peer-disabled:text-subtle">{label}</span>
  </label>
));
Checkbox.displayName = "Checkbox";
