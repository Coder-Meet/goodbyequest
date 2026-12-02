import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** `now`: the step being done. `later`: not reached yet. `done`: finished, shown as a summary. */
type StepStatus = "now" | "later" | "done";

/**
 * One numbered row of the sign-in sheet (the prototype's `.ss-row`): the step's number in
 * Bricolage on the left, in ink while it is the current step, and the step on the right.
 */
export function StepRow({ number, status, children }: { number: 1 | 2; status: StepStatus; children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid grid-cols-[64px_minmax(0,1fr)] gap-x-4 border-b border-border pb-[22px] pt-[18px]",
        "max-tablet:grid-cols-[36px_minmax(0,1fr)] max-tablet:gap-x-2.5 max-tablet:pb-5 max-tablet:pt-4",
        status === "later" && "text-subtle",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pt-0.5 font-display text-[2.5rem] leading-[0.9] max-tablet:text-[1.75rem]",
          status === "now" ? "text-foreground" : "text-subtle",
        )}
      >
        {number}
      </span>
      <div className="grid min-w-0 gap-2.5">{children}</div>
    </div>
  );
}
