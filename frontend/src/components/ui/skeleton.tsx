import { cn } from "@/lib/cn";

/**
 * A still 10px bar in the hover ground (DESIGN-SPEC e, Skeleton). It pulses only after 400ms, and
 * never with reduced motion. Always put it beside words that say what is loading.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn("skeleton-pulse h-2.5 bg-muted", className)} {...props} />;
}

export { Skeleton };
