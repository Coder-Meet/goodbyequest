import { type RefObject, useLayoutEffect, useRef } from "react";
import { OfflineBanner, type OfflineBannerProps } from "@/components/states/OfflineBanner";
import { cn } from "@/lib/cn";
import { useOnlineStatus } from "@/lib/hooks/useOnlineStatus";
import { useClaimOfflineStrip } from "./offlineStripClaim";

/**
 * The custom property on the page area (`<main>`) that holds the drawn strip's height. A page's own
 * sticky parts (an anchor strip, column heads) add it to their offset, `var(--offline-strip, 0px)`,
 * so they sit under the strip instead of behind it, however many lines it wraps to.
 */
const OFFLINE_STRIP_HEIGHT = "--offline-strip";

/** Keeps `OFFLINE_STRIP_HEIGHT` on the page area equal to the strip's height while it is drawn. */
function usePublishedHeight(strip: RefObject<HTMLElement>): void {
  // The strip mounts and unmounts with the connection, so the effect runs again on each change.
  const online = useOnlineStatus();
  useLayoutEffect(() => {
    const element = strip.current;
    const area = element?.closest("main");
    if (element == null || area == null) return undefined;
    const publish = () => area.style.setProperty(OFFLINE_STRIP_HEIGHT, `${element.offsetHeight}px`);
    publish();
    // The strip wraps to a second line on narrow screens and as the window changes width.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      area.style.removeProperty(OFFLINE_STRIP_HEIGHT);
    };
  }, [online, strip]);
}

/**
 * The offline strip of an /app page (G-26; DESIGN-SPEC f, States): put it right after the page's
 * `PageHeader`. It sticks under the head while the page scrolls (on phones, where the head scrolls
 * away, at the top), tells the shell not to draw its own, and publishes its height as
 * `--offline-strip`. Pass what the page shows and when its data is from (`showing="courses"`, the
 * main query's `dataUpdatedAt`) so the strip can say how old it is. Renders nothing online.
 */
export function PageOfflineStrip({ className, ...props }: OfflineBannerProps) {
  useClaimOfflineStrip();
  const strip = useRef<HTMLDivElement>(null);
  usePublishedHeight(strip);
  return <OfflineBanner ref={strip} {...props} className={cn("sticky top-page-head z-[14] max-tablet:top-0", className)} />;
}
