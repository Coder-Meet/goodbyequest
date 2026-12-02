import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Takes the composer's place when nothing more can be sent (spec e, Composer: "Locked variants …
 * replace the composer with a muted bar: one sentence and 'Start a new chat' or the email address").
 */
export function LockedComposer({ message, action, className }: { message: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border border-transparent bg-muted py-2 pl-3 pr-2", className)}>
      {/* Beside its action while the sentence keeps 6rem, as drawn; under a long action (the email
          address) in the narrow Schedule AI panel it takes the full width instead of a sliver. */}
      <p className="min-w-0 flex-1 basis-24 text-small">{message}</p>
      {action}
    </div>
  );
}
