import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { linkClassName } from "@/components/common/Links";
import { cn } from "@/lib/cn";
import { allUsed, CHECKED_WHEN, EVERY_TERM, PER_TERM, SLOTS } from "./copy";

/**
 * The drawn slot counter (watchlist.html `.wl-slots`): one slot per section the term allows, the
 * used ones filled. Until the list has loaded nothing is counted, so the slots are blank and the
 * number is a dash, never "0" (WL-03).
 */
function SlotCounter({ used }: { used: number | null }) {
  return (
    <div className="wl-slots">
      <span aria-hidden="true" className="inline-flex gap-1.5">
        {Array.from({ length: SLOTS }, (_, slot) => (
          <span
            key={slot}
            className={cn("wl-slot", used === null ? "bg-muted" : slot < used ? "bg-foreground" : "wl-slot--empty")}
          />
        ))}
      </span>
      {/* Until the list is in, the loading line or the error says what is going on; a dash is not read out. */}
      <p aria-hidden={used === null || undefined}>
        <span className={cn("font-mono text-body font-semibold tabular", used === null && "text-subtle")}>{used ?? "–"}</span>{" "}
        <span className="text-muted-foreground">of</span> <span className="font-mono tabular">{SLOTS}</span>{" "}
        <span className="text-muted-foreground">slots</span>
      </p>
    </div>
  );
}

interface WatchlistMarginProps {
  /** Sections watched in the term, or null until the list has loaded. */
  used: number | null;
  termLabel: string;
  /** More than one term is posted, so the alerts of the others need saying. */
  severalTerms: boolean;
}

/**
 * The chapter's margin: the slots, the per-term limit and, once the list is in, which term it shows
 * with a way to change it (WL-02 to WL-05).
 */
export function WatchlistMargin({ used, termLabel, severalTerms }: WatchlistMarginProps) {
  const limitLine = used === null || used === 0 ? PER_TERM : used >= SLOTS ? `${PER_TERM} ${allUsed(termLabel)}` : `${PER_TERM} ${CHECKED_WHEN}`;
  return (
    <div className="wl-margin">
      <SlotCounter used={used} />
      <p className="max-w-[64ch] text-small text-muted-foreground">{limitLine}</p>
      {used !== null && (
        <p className="text-small text-muted-foreground">
          Showing {termLabel}. {severalTerms && `${EVERY_TERM} `}
          <Link to={{ pathname: routes.settings(), hash: "term" }} className={cn(linkClassName, "text-foreground")}>
            Change term
          </Link>
        </p>
      )}
    </div>
  );
}
