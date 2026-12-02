import { useEffect } from "react";
import { useCatalogueSize } from "@/api";
import { useChatThreads } from "@/api/hooks/chat";
import { useSchedules } from "@/api/hooks/schedules";
import { useWatchlist } from "@/api/hooks/watchlist";
import { limits } from "@/content/limits";
import { formatCount } from "@/lib/format";
import type { NavCounts } from "./nav";

interface RailCountProbesProps {
  /** The resolved term, or null while the term gate holds the pages. */
  termCode: string | null;
  /** Receives each count as it loads or changes, and `undefined` for one that is gone. */
  onCounts: (counts: NavCounts) => void;
}

/**
 * The rail's counts (DESIGN-SPEC e: AI Chat 3, Schedule 2, Courses 10,950, Watchlist 4/5), read from
 * the queries the pages share, so they follow every change the pages make. The catalogue's size is
 * the total of a one-row search (lead ruling 13g), which every app start can afford. Renders
 * nothing: it reports the figures to the rail. The term-keyed ones wait for the term (G-13), in a component of their own
 * because their hooks need one. Loaded on its own after the shell (see CountedNavList).
 */
export function RailCountProbes({ termCode, onCounts }: RailCountProbesProps) {
  return (
    <>
      <ChatCount onCounts={onCounts} />
      {termCode !== null && <TermCounts termCode={termCode} onCounts={onCounts} />}
    </>
  );
}

function ChatCount({ onCounts }: Pick<RailCountProbesProps, "onCounts">) {
  const threads = useChatThreads().data;
  const chat = threads === undefined ? undefined : formatCount(threads.length);
  useEffect(() => onCounts({ chat }), [chat, onCounts]);
  return null;
}

function TermCounts({ termCode, onCounts }: { termCode: string; onCounts: RailCountProbesProps["onCounts"] }) {
  const schedules = useSchedules(termCode).data;
  const watched = useWatchlist(termCode).data;
  const catalogue = useCatalogueSize(termCode).data;
  const schedule = schedules === undefined ? undefined : formatCount(schedules.length);
  const watchlist = watched === undefined ? undefined : `${watched.length}/${limits.watchlistPerTerm}`;
  const courses = catalogue === undefined ? undefined : formatCount(catalogue);
  useEffect(() => onCounts({ schedule, courses, watchlist }), [schedule, courses, watchlist, onCounts]);
  // Without a term there is nothing to count; the figures of the last one must not stay.
  useEffect(() => () => onCounts({ schedule: undefined, courses: undefined, watchlist: undefined }), [onCounts]);
  return null;
}
