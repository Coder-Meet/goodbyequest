import type { UseQueryResult } from "@tanstack/react-query";
import type { ApiError, Term } from "@/api";
import { ShowMore } from "@/components/common/ShowMore";
import { StatusBadge, StatusMark } from "@/components/common/StatusBadge";
import { Stepper } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import type { Section } from "@/domain/section";
import { formatCount } from "@/lib/format";
import { type SeatSummary, seatSummary } from "../lib/summary";

/** Rows a course shows before "Show all" (CO-28). */
export const COLLAPSED_SECTIONS = 2;

/**
 * A line of the cell: a mark or badge, then words that, should one sentence alone be wider than the
 * column (200px from 768 to 1023), end in an ellipsis rather than run under whatever follows.
 */
const cell = "inline-flex min-w-0 max-w-full items-center gap-2 whitespace-nowrap text-dense";
const words = "min-w-0 truncate";
/** Words and a button: the button moves under the words when the two do not fit side by side. */
const withButton = "flex min-w-0 flex-wrap items-center justify-between gap-x-2";
const figure = "font-mono tabular";

function SummaryWords({ summary }: { summary: SeatSummary }) {
  switch (summary.kind) {
    case "single": {
      const { enrolled, capacity, status } = summary.section.seats;
      if (status === "unknown") return <StatusBadge tone="unknown" />;
      return (
        <>
          <StatusBadge tone={status} />
          <span className={`${words} ${figure} text-data text-muted-foreground`}>
            <span aria-hidden="true">
              {formatCount(enrolled)}/{formatCount(capacity)}
            </span>
            <span className="sr-only">
              {formatCount(enrolled)} of {formatCount(capacity)} seats taken
            </span>
          </span>
        </>
      );
    }
    case "withRoom":
      return (
        <>
          <StatusBadge tone={summary.tone} />
          <span className={`${words} text-muted-foreground`}>
            <span className={figure}>{summary.withRoom}</span> of <span className={figure}>{summary.total}</span> {summary.noun}
          </span>
        </>
      );
    case "allFull":
      return (
        <>
          <StatusBadge tone="full" />
          <span className={`${words} text-muted-foreground`}>
            all <span className={figure}>{summary.total}</span> {summary.noun}
          </span>
        </>
      );
    case "someFull":
      return (
        <>
          <StatusBadge tone="full" />
          <span className={`${words} text-muted-foreground`}>
            <span className={figure}>{summary.full}</span> of <span className={figure}>{summary.total}</span> {summary.noun} full
          </span>
        </>
      );
    case "unknown":
      return (
        <>
          <StatusBadge tone="unknown" />
          <span className={`${words} text-muted-foreground`}>
            <span className={figure}>{summary.total}</span> {summary.noun}
          </span>
        </>
      );
  }
}

export interface SectionsSummaryProps {
  sections: UseQueryResult<Section[], ApiError>;
  term: Term;
  /** The id of the course's section table, which "Show all" opens. */
  tableId: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}

/**
 * The course row's sections cell (DESIGN-SPEC e, Course row; m.4): the seats of its main type in a
 * word and a count ("Open · 4 of 4 lectures"), with "Show all 9"; or, in place, "Loading sections…"
 * (CO-24), or offline "Sections paused while offline", "Couldn't load sections · Retry" (CO-26: a failure is never "no sections"), or "Not offered
 * in Winter 2027" (CO-27). Buttons sit above the row's link, so they work where the link covers.
 */
export function SectionsSummary({ sections, term, tableId, expanded, onExpandedChange }: SectionsSummaryProps) {
  const { data } = sections;
  if (data === undefined) {
    if (sections.isError) {
      return (
        <span className={withButton}>
          <span className={cell}>
            <StatusMark tone="full" />
            <span className={words}>Couldn’t load sections</span>
          </span>
          <Button variant="link" onClick={() => void sections.refetch()} className="z-[1] text-dense">
            Retry
          </Button>
        </span>
      );
    }
    // Offline, the request waits for the connection (G-26): saying it is loading would be untrue.
    if (sections.fetchStatus === "paused") {
      return (
        <span className={`${cell} text-muted-foreground`}>
          <StatusMark tone="unknown" />
          <span className={words}>Sections paused while offline</span>
        </span>
      );
    }
    return (
      <span className={`${cell} text-muted-foreground`}>
        <Stepper />
        <span className={words}>Loading sections…</span>
      </span>
    );
  }

  const summary = seatSummary(data);
  if (summary === null) {
    return (
      <span className={cell}>
        <StatusMark tone="unknown" />
        <span className={words}>
          Not offered <span className="text-muted-foreground">in {term.label}</span>
        </span>
      </span>
    );
  }
  return (
    <span className={withButton}>
      <span className={cell}>
        <SummaryWords summary={summary} />
      </span>
      <ShowMore
        expanded={expanded}
        onExpandedChange={onExpandedChange}
        total={data.length}
        collapsedCount={COLLAPSED_SECTIONS}
        controls={tableId}
        className="z-[1]"
      />
    </span>
  );
}
