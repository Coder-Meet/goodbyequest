import { LoadingLine } from "@/components/states/Stepper";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import type { TurnSize } from "./Turns";

/**
 * A conversation that is still loading (map 5.10; CH-29; spec m.5 ai-loading): a student's turn and
 * a reply as still bars under their keys and rules, then the stepper and what is loading. Shown in
 * place of the thread, never the previous thread's messages.
 */
export function ConversationSkeleton({ speaker, size = "default", className }: { speaker: string; size?: TurnSize; className?: string }) {
  const gap = size === "compact" ? "gap-3" : "gap-4";
  return (
    <div className={cn("grid", gap, className)}>
      <div aria-hidden="true" className={cn("grid", gap)}>
        <div className="grid gap-3 border-t border-border pt-2">
          <p className="type-label">You</p>
          <Skeleton className="w-[78%]" />
          <Skeleton className="w-[44%]" />
        </div>
        <div className="grid gap-3 border-t-2 border-ink pt-2">
          <p className="type-label">{speaker}</p>
          <Skeleton className="w-[94%]" />
          <Skeleton className="w-[88%]" />
          <Skeleton className="w-[62%]" />
        </div>
      </div>
      <LoadingLine>Loading this conversation…</LoadingLine>
    </div>
  );
}
