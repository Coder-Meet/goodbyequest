import type { Term } from "@/api";
import { RefreshIcon } from "@/components/common/icons";
import { StatusMark } from "@/components/common/StatusBadge";
import { SkeletonRows } from "@/components/states/Skeletons";
import { Stepper } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { localDateOf } from "@/domain/dates";
import { weekDates } from "../lib/calendar";
import { classSpan, openingDate } from "../lib/term";
import { DEFAULT_VIEW } from "../lib/view";
import { dayColumn } from "../lib/week";
import { PanelSection } from "./panel/PanelSection";
import { WeekGrid } from "./WeekGrid";

export type FrameState = { kind: "loading" } | { kind: "error"; message: string; retrying: boolean; onRetry: () => void };

/**
 * The page before a schedule is on screen (SC-01, SC-05; spec f `?state=loading`, `error`; map
 * 5.10): the ruled week stays in place, with what is loading, or what failed, what is safe and Retry.
 * Never a blank grid and never the empty state.
 */
export function ScheduleFrame({ term, state }: { term: Term; state: FrameState }) {
  const today = localDateOf(new Date());
  const dates = weekDates(openingDate(today, classSpan([], term.code)), [1, 2, 3, 4, 5]);
  const columns = dates.map((date) => dayColumn(date, [], [], []));
  return (
    <div className="sc">
      <div className="sc-main">
        <div className="sc-bar" />
        <WeekGrid
          columns={columns}
          view="week"
          hours={DEFAULT_VIEW.hours}
          today={today}
          label={state.kind === "loading" ? "Your schedule, loading" : "Your schedule, not loaded"}
          busy={state.kind === "loading"}
          overlay={
            state.kind === "loading" ? (
              <p role="status" className="sc-float flex items-center gap-2 bg-calendar px-2.5 py-1.5 text-ui">
                <Stepper />
                Loading your schedules…
              </p>
            ) : (
              <div role="alert" className="sc-float grid gap-3 border-t-2 border-ink bg-popover px-4 py-3.5">
                <p className="max-w-[62ch] text-ui">
                  <StatusMark tone="full" className="mr-1.5" />
                  <span className="font-medium text-destructive">Your schedules didn’t load. </span>
                  {state.message} They are saved with your account; nothing is lost.
                </p>
                <Button variant="secondary" className="justify-self-start" pending={state.retrying} onClick={state.onRetry}>
                  {!state.retrying && <RefreshIcon />}
                  Retry
                </Button>
              </div>
            )
          }
        />
      </div>
      <aside className="sc-panel" aria-label="Schedule details">
        <PanelSection title="Your schedule" lead>
          {state.kind === "loading" ? (
            <SkeletonRows rows={5} label="Loading conflicts, walks and Schedule AI…" />
          ) : (
            <p className="text-small">Conflicts, walks and Schedule AI need your schedule, so they wait for it too. Your watchlist alerts are checked either way.</p>
          )}
        </PanelSection>
      </aside>
    </div>
  );
}
