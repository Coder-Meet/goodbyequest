import { RefreshIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/format";
import type { CourseSeats, SeatFreshness } from "../useCourseSeats";

/** "Seats updated 15:22" or "Saved seats, not live": how old the counts on screen are. */
function FreshnessLabel({ freshness }: { freshness: SeatFreshness }) {
  switch (freshness.kind) {
    case "checking":
      return null;
    case "live":
      return freshness.at === null ? (
        <>Live seats</>
      ) : (
        <>
          Seats updated{" "}
          <time dateTime={freshness.at.toISOString()} className="font-mono font-semibold tabular text-foreground">
            {formatClock(freshness.at)}
          </time>
        </>
      );
    case "saved":
      return <>Saved seats, not live</>;
  }
}

export interface SeatsFreshnessProps {
  seats: CourseSeats;
  /** `head`: the page head on wide screens ("Refresh seats"). `chapter`: the sections head on phones ("Refresh"). */
  place: "head" | "chapter";
  className?: string;
}

/**
 * The seats' age and the refresh control (CD-15; DESIGN-SPEC m.7). Pressing Refresh keeps the counts
 * on screen and turns the button into its loading state until UW answers.
 */
export function SeatsFreshness({ seats, place, className }: SeatsFreshnessProps) {
  const { freshness, refreshing, refresh } = seats;
  const pending = refreshing || freshness.kind === "checking";
  const idleLabel = place === "head" ? "Refresh seats" : "Refresh";
  const pendingLabel = freshness.kind === "checking" ? "Checking seats…" : place === "head" ? "Refreshing seats…" : "Refreshing…";
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <p role="status" className="text-small text-muted-foreground">
        <FreshnessLabel freshness={freshness} />
      </p>
      <Button variant="secondary" size="sm" pending={pending} onClick={refresh}>
        {!pending && <RefreshIcon />}
        {pending ? pendingLabel : idleLabel}
      </Button>
    </div>
  );
}
