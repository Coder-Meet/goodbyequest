import { forwardRef } from "react";
import { cn } from "@/lib/cn";
import { formatClock, formatDate } from "@/lib/format";
import { useOfflineSince, useOnlineStatus } from "@/lib/hooks/useOnlineStatus";

export interface OfflineBannerProps {
  /** What the page is showing from before the connection went, as a plural noun: "courses". */
  showing?: string;
  /**
   * When the page's data was fetched, in milliseconds since the epoch: TanStack Query's
   * `dataUpdatedAt` (0 means never). Without it the strip only says when the connection went,
   * because the data may be older than that.
   */
  dataUpdatedAt?: number;
  className?: string;
}

/**
 * The connection is gone (checklist G-26; DESIGN-SPEC f, States): an ink strip under the page head
 * with a dashed mark, the time the page's data is from, and what pauses. Renders nothing online.
 */
export const OfflineBanner = forwardRef<HTMLDivElement, OfflineBannerProps>(function OfflineBanner({ showing, dataUpdatedAt, className }, ref) {
  const online = useOnlineStatus();
  const since = useOfflineSince();
  if (online) return null;
  const dataFrom = dataUpdatedAt === undefined || dataUpdatedAt === 0 ? null : new Date(dataUpdatedAt);
  return <OfflineStrip ref={ref} dataFrom={dataFrom} offlineSince={since} showing={showing} className={className} />;
});

export interface OfflineStripProps {
  /** When the data on screen is from. Printed as the time the page is "as it was". */
  dataFrom: Date | null;
  /** When the connection went. Printed only when the data's own time is unknown. */
  offlineSince: Date | null;
  showing?: string;
  className?: string;
}

/** A time in mono (spec d.1), with the day in front when it is not today. */
function StripTime({ at }: { at: Date }) {
  const today = new Date().toDateString() === at.toDateString();
  return (
    <>
      {today ? "at " : `on ${formatDate(at, "dayMonth")} at `}
      <time dateTime={at.toISOString()} className="font-mono tabular">
        {formatClock(at)}
      </time>
    </>
  );
}

/** The strip's first sentence: how old what is on screen is, as far as the page can honestly say. */
function OfflineLead({ dataFrom, offlineSince, showing }: Omit<OfflineStripProps, "className">) {
  if (dataFrom !== null) {
    return (
      <>
        You’re offline. Showing {showing === undefined ? "this page as it was" : `${showing} as they were`} <StripTime at={dataFrom} />.
      </>
    );
  }
  if (offlineSince !== null) {
    return (
      <>
        You went offline <StripTime at={offlineSince} />.
      </>
    );
  }
  return <>You’re offline.</>;
}

/** The strip itself, for a page that knows it is offline (and for the component gallery). */
export const OfflineStrip = forwardRef<HTMLDivElement, OfflineStripProps>(function OfflineStrip({ dataFrom, offlineSince, showing, className }, ref) {
  return (
    <div ref={ref} role="status" className={cn("flex min-h-11 items-start gap-2.5 bg-ink px-margin py-2 text-ui text-ink-foreground", className)}>
      <span aria-hidden="true" className="mt-1.5 size-[9px] shrink-0 outline-dashed outline-[1.5px] -outline-offset-[1.5px] outline-current" />
      <p>
        <OfflineLead dataFrom={dataFrom} offlineSince={offlineSince} showing={showing} /> Search, seat counts and chat pause until you’re back.
      </p>
    </div>
  );
});
