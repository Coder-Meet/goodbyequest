import { type ReactNode, useCallback, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type Term, useFailureWhileRetrying, useSelectedTerm, useTerms, useWatchlist } from "@/api";
import { useSession } from "@/auth/AuthContext";
import { RefreshIcon, WatchlistIcon } from "@/components/common/icons";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import type { WatchlistItem } from "@/domain/watchlist";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/format";
import { PageOfflineStrip } from "@/shell/PageOfflineStrip";
import { alertRule, limitNote, NO_SLOTS_LEFT, ORDER_NOTE, SEATS_CHECKING, SEATS_MIXED, SEATS_SAVED, SLOTS } from "./copy";
import { groupByStatus } from "./lib/groups";
import type { SeatsLine } from "./lib/liveSeats";
import { StopWatchingDialog } from "./StopWatchingDialog";
import { UnsubscribePrompt } from "./UnsubscribePrompt";
import { useSeatOpenedToasts } from "./useSeatOpenedToasts";
import { useWatchedSeats } from "./useWatchedSeats";
import { useWatchlistEdits } from "./useWatchlistEdits";
import { WatchlistMargin } from "./WatchlistMargin";
import { removeButtonId, WatchlistRow } from "./WatchlistRow";
import { ColumnHeads, EmptyRows, GroupedRows, LoadError, LoadingRows, Sheet } from "./WatchlistSheet";
import "./watchlist.css";

const HEADING_ID = "watched-sections";
/** The alert email's "Unsubscribe" link opens the page with this (WL-21). */
const UNSUBSCRIBE_PARAM = "unsubscribe";

/**
 * The watchlist (`/app/watchlist`; map 2.14, `watchlist.html`): the selected term's watched sections
 * grouped by seat status, with UW's live seat counts and how old they are, each row's alert and a way to stop
 * watching it, the five slots of the term, and the unsubscribe prompt the alert email links to.
 */
export function Component() {
  const term = useSelectedTerm();
  // The term gate renders /app pages only once the term is resolved, so this does not happen here.
  if (term === null) return null;
  // Another term is another list: its own loading state, dialogs and toasts (WL-22).
  return <WatchlistPage key={term.code} term={term} />;
}

function WatchlistPage({ term }: { term: Term }) {
  const watchlist = useWatchlist(term.code);
  const watchlistLoad = useFailureWhileRetrying(watchlist);
  const terms = useTerms().data?.terms ?? [term];
  const edits = useWatchlistEdits(term.code);
  const email = useSession().user?.email ?? null;
  const [params, setParams] = useSearchParams();
  const [asking, setAsking] = useState<{ item: WatchlistItem; open: boolean } | null>(null);
  // The row whose remove button takes focus once a removed row has gone.
  const focusAfterRemoval = useRef<number | null>(null);

  // The list's own seat numbers are the server's stored copy; the live ones are laid over them.
  const seats = useWatchedSeats(watchlist.data, term.code);
  const items = watchlist.data === undefined ? undefined : seats.items;
  const used = items === undefined ? null : items.length;
  // When the list was read: what "today" means for an alert email's date.
  const asOf = new Date(watchlist.dataUpdatedAt);
  const groups = items === undefined ? [] : groupByStatus(items);
  useSeatOpenedToasts(watchlist.data, watchlist.dataUpdatedAt);

  const closeUnsubscribe = useCallback(() => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(UNSUBSCRIBE_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [setParams]);

  const stopWatching = (item: WatchlistItem) => {
    const order = groups.flatMap((group) => group.items);
    const index = order.findIndex((candidate) => candidate.id === item.id);
    focusAfterRemoval.current = (order[index + 1] ?? order[index - 1])?.id ?? null;
    return edits.stopWatching(item);
  };

  const refresh = () => {
    void watchlist.refetch();
    seats.refresh();
  };

  let list: ReactNode;
  if (items === undefined) {
    list = watchlistLoad.failure !== null ? (
      <Sheet>
        <ColumnHeads inTable={false} />
        <LoadError error={watchlistLoad.failure} retrying={watchlistLoad.retrying} onRetry={() => void watchlist.refetch()} />
      </Sheet>
    ) : (
      <Sheet busy>
        <ColumnHeads inTable={false} />
        <LoadingRows />
      </Sheet>
    );
  } else if (items.length === 0) {
    list = (
      <Sheet>
        <ColumnHeads inTable={false} />
        <EmptyRows />
      </Sheet>
    );
  } else {
    list = (
      <Sheet label={`Watched sections, ${term.label}`}>
        <ColumnHeads inTable />
        <GroupedRows
          groups={groups}
          row={(item) => (
            <WatchlistRow
              key={item.id}
              item={item}
              termLabel={term.label}
              asOf={asOf}
              seatsFrom={seats.sourceOf(item.id)}
              pending={edits.pendingEdit(item.id)}
              onToggleAlert={(enabled) => edits.toggleAlert(item, enabled)}
              onRemove={() => setAsking({ item, open: true })}
            />
          )}
        />
      </Sheet>
    );
  }

  const full = used !== null && used >= SLOTS;
  const headNote = items === undefined ? (watchlist.isError ? null : "Loading") : items.length === 0 ? null : full ? NO_SLOTS_LEFT : ORDER_NOTE;

  return (
    <>
      <WatchlistHead
        termLabel={term.label}
        used={used}
        seats={items === undefined ? null : seats.line}
        refreshing={watchlist.isFetching || seats.fetching}
        onRefresh={refresh}
      />
      <PageOfflineStrip showing="watched sections" dataUpdatedAt={watchlist.dataUpdatedAt} />
      <section
        aria-labelledby={HEADING_ID}
        className="wl-chapter grid px-margin pb-12 pt-7 max-tablet:pt-4"
      >
        <WatchlistMargin used={used} termLabel={term.label} severalTerms={terms.length > 1} />
        <div className="min-w-0 max-tablet:contents">
          {params.get(UNSUBSCRIBE_PARAM) === "true" && <UnsubscribePrompt terms={terms} setAlert={edits.setAlert} onClose={closeUnsubscribe} />}
          <header className="flex items-baseline justify-between gap-4 border-b-2 border-b-ink pb-3 max-tablet:order-1">
            <h2 id={HEADING_ID} tabIndex={-1} className="text-title-2">
              Watched sections
            </h2>
            {headNote !== null && <p className="text-small text-muted-foreground max-tablet:hidden">{headNote}</p>}
          </header>
          <div className="max-tablet:order-3">
            {list}
            {full && (
              <p className="flex min-h-10 items-center gap-3 border-b border-border bg-card px-3 py-2 text-ui">
                <WatchlistIcon size={16} className="shrink-0" />
                <span>
                  <b className="font-semibold">
                    {SLOTS} of {SLOTS}.
                  </b>{" "}
                  {limitNote(term.label)}
                </span>
              </p>
            )}
            {used !== null && used > 0 && <p className="pt-3.5 text-small text-muted-foreground">{alertRule(email)}</p>}
          </div>
        </div>
      </section>
      <StopWatchingDialog
        item={asking?.item ?? null}
        open={asking?.open ?? false}
        used={used ?? 0}
        asOf={asOf}
        onOpenChange={(open) => setAsking((current) => (current === null ? null : { ...current, open }))}
        onConfirm={stopWatching}
        onClosedAfterRemoval={() => {
          const next = focusAfterRemoval.current;
          return (next === null ? null : document.getElementById(removeButtonId(next))) ?? document.getElementById(HEADING_ID);
        }}
      />
    </>
  );
}

interface WatchlistHeadProps {
  termLabel: string;
  used: number | null;
  /** What the seat counts on screen are; null until the list has loaded. */
  seats: SeatsLine | null;
  refreshing: boolean;
  onRefresh: () => void;
}

/** "Seats updated 15:22" when every count is UW's, read at that time or later; otherwise what they are. */
function SeatsAge({ seats }: { seats: SeatsLine | null }) {
  switch (seats?.kind) {
    case undefined:
    case "none":
      return (
        <>
          Seats <b className="font-mono font-semibold text-foreground">–</b>
        </>
      );
    case "checking":
      return SEATS_CHECKING;
    case "saved":
      return SEATS_SAVED;
    case "mixed":
      return SEATS_MIXED;
    case "live":
      return (
        <>
          Seats updated{" "}
          <time dateTime={seats.at.toISOString()} className="font-mono font-semibold text-foreground tabular">
            {formatClock(seats.at)}
          </time>
        </>
      );
  }
}

/**
 * The page head: the slots used and the term beside the title; at the right how old the seat counts
 * are and "Refresh seats" (WL-02, WL-20). On phones the shell's header names the page and the term,
 * so only the seats line and its button stay. An empty list has no seats to refresh.
 */
function WatchlistHead({ termLabel, used, seats, refreshing, onRefresh }: WatchlistHeadProps) {
  const empty = used === 0;
  // The first reads have their own words ("Loading", "Checking seats…"); later ones are a refresh.
  const settled = seats !== null && seats.kind !== "checking";
  return (
    <PageHeader
      title="Watchlist"
      aside={
        <>
          <span className="font-mono text-body font-medium text-foreground tabular max-tablet:hidden">
            {used ?? "–"}/{SLOTS}
          </span>
          <span className="max-tablet:hidden">{termLabel}</span>
        </>
      }
      actions={
        empty ? undefined : (
          <>
            <p className="whitespace-nowrap text-small text-muted-foreground">
              <SeatsAge seats={seats} />
            </p>
            <Button variant="secondary" size="sm" pending={refreshing && settled} disabled={refreshing} onClick={onRefresh} className="min-w-32">
              {refreshing && settled ? (
                "Refreshing…"
              ) : (
                <>
                  <RefreshIcon />
                  Refresh seats
                </>
              )}
            </Button>
          </>
        )
      }
      className={cn("max-tablet:justify-end max-tablet:[&_h1]:sr-only", empty && "max-tablet:min-h-0 max-tablet:border-b-0 max-tablet:p-0")}
    />
  );
}
