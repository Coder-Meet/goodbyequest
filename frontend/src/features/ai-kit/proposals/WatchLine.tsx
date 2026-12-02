import { useId } from "react";
import { Link } from "react-router-dom";
import { useAddToWatchlist, useWatchlist } from "@/api";
import { routes } from "@/app/routes";
import { BellIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { limits } from "@/content/limits";
import type { Section, WatchlistItem } from "@/domain";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { AiText } from "../text/AiText";
import { smallLine } from "../text/smallLine";
import { fullSentence, slotsLeft } from "./proposalCopy";

interface WatchLineProps {
  /** The full section the change would put in the schedule. */
  section: Section;
  termCode: string;
  /** The section a swap replaces, when it is full too ("Full too, like LEC 003."). */
  fullLike: string | null;
  className?: string;
}

/** "Alert on", "Emailed 12 Nov", or nothing for an alert that is off (spec m.3). */
function alertWords(item: WatchlistItem): string | null {
  switch (item.alert) {
    case "armed":
      return "Alert on";
    case "sent":
      return item.lastNotifiedAt === null ? null : `Emailed ${formatDate(item.lastNotifiedAt)}`;
    case "off":
      return null;
  }
}

/** "Watching" over the alert's state, a link to the watchlist (spec m.3: a watched section never offers Watch again). */
function Watching({ item, name }: { item: WatchlistItem; name: string }) {
  const alert = alertWords(item);
  return (
    <Link
      to={routes.watchlist()}
      aria-label={`${name} is on your watchlist${alert === null ? "" : `, ${alert.toLowerCase()}`}. Open watchlist`}
      className="hit-44 inline-flex items-baseline gap-1.5 transition-colors duration-fast ui-hover:text-link"
    >
      <span className="font-medium underline decoration-1 underline-offset-[3px] [text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)]">
        Watching
      </span>
      {alert !== null && <span className="text-muted-foreground">{alert}</span>}
    </Link>
  );
}

function WatchAction({ section, termCode, used }: { section: Section; termCode: string; used: number | null }) {
  const reasonId = useId();
  const watch = useAddToWatchlist();
  const slotsFull = used !== null && used >= limits.watchlistPerTerm;
  return (
    <>
      <Button
        type="button"
        variant="link"
        pending={watch.isPending}
        disabled={slotsFull}
        aria-describedby={used === null ? undefined : reasonId}
        // The data layer shows a refusal (the 5-section limit, a lost connection) in a toast itself.
        onClick={() => watch.mutate({ section, termCode })}
      >
        {!watch.isPending && <BellIcon size={16} />}
        <span>
          {watch.isPending ? "Adding " : "Watch "}
          <span className="cx">{section.label}</span>
        </span>
      </Button>
      {used !== null && (
        <span id={reasonId} className="text-muted-foreground">
          {slotsLeft(used, limits.watchlistPerTerm)}
        </span>
      )}
    </>
  );
}

/**
 * Under a change that would put a full section in the schedule (spec e, Proposal card; m.3): the
 * plain fact, then Watch with the term's free slots, "Watching" once it is on the watchlist, or
 * Watch off with its reason when all five slots are used. The watchlist is read only for cards that
 * hold a full section, and shared with every other reader of the term's list.
 */
export function WatchLine({ section, termCode, fullLike, className }: WatchLineProps) {
  const watchlist = useWatchlist(termCode);
  const watched = watchlist.data?.find((item) => item.section.classNumber === section.classNumber) ?? null;
  return (
    // The line is 12px, its Watch button 14px as every button is (the prototype's `.btn` sets its own
    // size), so only the sentence takes the 12px codes.
    <p className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-0.5 border-t border-dashed border-border pt-1.5 text-small", className)}>
      <span className={smallLine}>
        <AiText text={fullSentence(fullLike)} />
      </span>
      {watched !== null ? (
        <Watching item={watched} name={`${section.courseId} ${section.label}`} />
      ) : (
        // While the list loads there is nothing to offer yet; a list that failed still lets the
        // student watch, since the server keeps the real count.
        !watchlist.isPending && <WatchAction section={section} termCode={termCode} used={watchlist.data?.length ?? null} />
      )}
    </p>
  );
}
