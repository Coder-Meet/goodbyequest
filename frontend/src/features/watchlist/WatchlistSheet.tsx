import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { userMessage } from "@/api";
import { routes } from "@/app/routes";
import { BellIcon, RefreshIcon } from "@/components/common/icons";
import { SeatCount } from "@/components/common/SeatCount";
import { StatusBadge, StatusMark, type StatusTone } from "@/components/common/StatusBadge";
import { Tag } from "@/components/common/Tag";
import { EmptyState } from "@/components/states/EmptyState";
import { LoadingLine } from "@/components/states/Stepper";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { SeatStatus } from "@/domain/seats";
import { cn } from "@/lib/cn";
import { ALERTS_STILL_ON, EMPTY_BODY, EMPTY_TITLE, LOAD_FAILED, LOADING } from "./copy";
import type { WatchlistGroup } from "./lib/groups";
import { area, rowClass } from "./rowLayout";

/**
 * The sheet every state of the list sits on: the 2px ink rule over the card ground. With rows it is
 * a table named by `label`; loading, failed and empty, it is a plain block that says so.
 */
export function Sheet({ label, busy, children }: { label?: string; busy?: boolean; children: ReactNode }) {
  return (
    <div
      role={label === undefined ? undefined : "table"}
      aria-label={label}
      aria-busy={busy || undefined}
      className="border-t-2 border-t-ink bg-card"
    >
      {children}
    </div>
  );
}

/**
 * Mono caps over the columns; phones drop them, each row says what it is. Outside a table (loading,
 * failed, empty) they are only drawn, so assistive tech does not meet a header with no table.
 */
export function ColumnHeads({ inTable }: { inTable: boolean }) {
  const header = inTable ? "columnheader" : undefined;
  return (
    <div
      role={inTable ? "row" : undefined}
      aria-hidden={inTable ? undefined : true}
      className={cn("min-h-8 items-center border-b border-border max-tablet:hidden", rowClass.head)}
    >
      <span role={header} className="type-label">
        Course
      </span>
      <span role={header} className="sr-only">
        Title and meeting
      </span>
      <span role={header} className="type-label text-right">
        Seats
      </span>
      <span role={header} className="type-label">
        Status
      </span>
      <span role={header} className="type-label">
        Alert
      </span>
      <span role={header} className="sr-only">
        Remove
      </span>
    </div>
  );
}

const GROUP_WORD: Record<SeatStatus, string> = { full: "Full", nearlyFull: "Nearly full", open: "Open", unknown: "Seats unknown" };

/** A group's head inside the table: its status mark, its word and how many rows it has. */
function GroupHead({ group }: { group: WatchlistGroup }) {
  return (
    <div role="row" className="flex min-h-8 items-center border-b border-border px-3 pb-0.5 pt-2.5">
      <span role="cell" className="inline-flex items-center gap-2 text-dense">
        <StatusMark tone={group.status} />
        <b className="font-semibold">{GROUP_WORD[group.status]}</b>
        <span className="font-mono text-data text-muted-foreground tabular">{group.items.length}</span>
      </span>
    </div>
  );
}

/** Rows drawn while the list loads, each bar where its cell will be. */
const SKELETON_ROWS = 3;

export function LoadingRows() {
  return (
    <>
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <div key={index} aria-hidden="true" className={cn("items-center border-b border-border py-2.5", rowClass.item)}>
          <span className={cn("grid gap-2", area.id)}>
            <Skeleton className="w-14" />
            <Skeleton className="w-16" />
          </span>
          <span className={cn("grid gap-2", area.title)}>
            <Skeleton style={{ width: "62%" }} />
            <Skeleton style={{ width: "44%" }} />
          </span>
          <span className={cn("grid justify-items-end", area.seats)}>
            <Skeleton className="h-3.5 w-16" />
          </span>
          <span className={cn("grid", area.status)}>
            <Skeleton className="w-12" />
          </span>
          <span className={cn("grid", area.alert)}>
            <Skeleton className="w-28" />
          </span>
          <span className={area.remove} />
        </div>
      ))}
      <LoadingLine className="min-h-10 px-3">{LOADING}</LoadingLine>
    </>
  );
}

/** A failed first load, in place of the rows: never the empty state (WL-07, BUG-11). */
export function LoadError({ error, retrying, onRetry }: { error: unknown; retrying: boolean; onRetry: () => void }) {
  return (
    <div role="alert" className="flex min-h-10 items-center gap-3 px-3 py-2 text-ui max-tablet:flex-wrap">
      <StatusMark tone="full" />
      <p className="min-w-0 flex-1">
        <b className="font-semibold">{LOAD_FAILED}</b> {userMessage(error)} {ALERTS_STILL_ON}
      </p>
      <Button variant="secondary" size="sm" pending={retrying} onClick={onRetry} className="ml-auto">
        {!retrying && <RefreshIcon />}
        Retry
      </Button>
    </div>
  );
}

/**
 * The shape a watched row takes, faded behind the empty state (DESIGN-SPEC e, Empty state: "the
 * watchlist with one ghost row at 45% opacity"). Illustrative and hidden from assistive tech: a
 * full section with its Notify me, the case the page exists for. Inert, so nothing in it can be
 * reached, and its faded words count as an inactive example rather than text to read (WCAG 1.4.3).
 */
function GhostRow() {
  const tone: StatusTone = "full";
  return (
    <div ref={makeInert} className={cn("items-center border-b border-border py-2.5", rowClass.item)}>
      <span className={cn("grid justify-items-start gap-1.5 self-start pt-0.5 max-tablet:flex max-tablet:items-center", area.id)}>
        <span className="font-mono text-data font-medium">BET 210</span>
        <Tag label="LEC 081" />
      </span>
      <span className={cn("grid min-w-0 gap-0.5", area.title)}>
        <span className="font-medium 2xl:truncate">Business Technology and Infrastructure</span>
        <span className="text-small text-muted-foreground">Online · Instructor TBA</span>
      </span>
      <span className={cn("grid justify-items-end", area.seats)}>
        <SeatCount enrolled={250} capacity={250} status={tone} size="large" />
      </span>
      <span className={area.status}>
        <StatusBadge tone={tone} />
      </span>
      <span className={area.alert}>
        <span className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}>
          <BellIcon />
          Notify me
        </span>
      </span>
      <span className={area.remove} />
    </div>
  );
}

/** React 18 does not know the `inert` attribute, so it is set on the element itself. */
function makeInert(node: HTMLElement | null) {
  node?.setAttribute("inert", "");
}

/** No watched sections in the term: the structure, one sentence, one action (WL-06). */
export function EmptyRows() {
  return (
    <EmptyState
      title={EMPTY_TITLE}
      ghost={<GhostRow />}
      action={
        <Link to={routes.courses()} className={cn(buttonVariants({ variant: "secondary" }))}>
          Browse courses
        </Link>
      }
    >
      {EMPTY_BODY}
    </EmptyState>
  );
}

/** The rows, grouped Full, Nearly full, Open (WL-08). */
export function GroupedRows({ groups, row }: { groups: readonly WatchlistGroup[]; row: (item: WatchlistGroup["items"][number]) => ReactNode }) {
  return (
    <>
      {groups.map((group) => (
        <Fragment key={group.status}>
          <GroupHead group={group} />
          {group.items.map(row)}
        </Fragment>
      ))}
    </>
  );
}
