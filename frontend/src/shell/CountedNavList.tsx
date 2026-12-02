import { lazy, Suspense, useCallback, useState } from "react";
import { SilentBoundary } from "@/app/SilentBoundary";
import type { NavCounts } from "./nav";
import { NavList } from "./NavList";

// The counts read the chat, schedule and watchlist data, whose code the pages share. Loaded after
// the shell, it keeps that code out of the shell's chunk and the first paint of every /app page.
const RailCountProbes = lazy(() => import("./RailCountProbes").then((module) => ({ default: module.RailCountProbes })));

interface CountedNavListProps {
  /** The resolved term, or null while the term gate holds the pages. */
  termCode: string | null;
  iconsOnly: boolean;
  chatHistorySlotRef: (element: HTMLDivElement | null) => void;
}

/**
 * The rail's destinations with their counts. A count that has not loaded, or failed, is simply not
 * printed, and if the counts' code cannot be loaded the destinations stay without them.
 */
export function CountedNavList({ termCode, iconsOnly, chatHistorySlotRef }: CountedNavListProps) {
  const [counts, setCounts] = useState<NavCounts>({});
  const report = useCallback((changed: NavCounts) => setCounts((current) => ({ ...current, ...changed })), []);
  return (
    <>
      <NavList iconsOnly={iconsOnly} counts={counts} chatHistorySlotRef={chatHistorySlotRef} />
      <SilentBoundary name="Rail counts">
        <Suspense fallback={null}>
          <RailCountProbes termCode={termCode} onCounts={report} />
        </Suspense>
      </SilentBoundary>
    </>
  );
}
