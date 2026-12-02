import { Fragment, type ReactNode } from "react";
import { PageHeader } from "@/components/common/PageHeader";
import { ProposalTag } from "@/components/common/Counts";
import { StatusBadge } from "@/components/common/StatusBadge";
import { AiIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { flags } from "@/config/flags";
import { plural, pluralize } from "@/lib/format";

export interface ScheduleHeadProps {
  /** The schedule picker, or "No schedule" while there is none to pick. */
  picker: ReactNode;
  termLabel: string;
  scheduleCount: number | null;
  /** The plan's conflicts; null while there is no plan to check (no schedule, or nothing on it). */
  conflicts: number | null;
  /** P-numbers of the proposals waiting on the card. */
  waiting: readonly number[];
  onReview: () => void;
  aiOpen: boolean;
  onAskAi: (() => void) | null;
}

/**
 * The page head (spec f, Schedule): "Schedule", the schedule picker and "Winter 2027 · 2 schedules";
 * on the right the plan's conflicts, the changes waiting, and Ask AI (AI-01). On phones the shell's
 * header names the page, so the title is kept for screen readers only.
 */
export function ScheduleHead({ picker, termLabel, scheduleCount, conflicts, waiting, onReview, aiOpen, onAskAi }: ScheduleHeadProps) {
  return (
    <PageHeader
      title="Schedule"
      className="max-tablet:flex-nowrap max-tablet:py-1 max-tablet:[&_h1]:sr-only"
      aside={
        <>
          {picker}
          {scheduleCount !== null && (
            <span className="max-xl:hidden">
              {termLabel} · {plural(scheduleCount, "schedule")}
            </span>
          )}
        </>
      }
      actions={
        <>
          {conflicts !== null &&
            (conflicts > 0 ? (
              <StatusBadge tone="full">{`${conflicts} ${pluralize(conflicts, "conflict")}`}</StatusBadge>
            ) : (
              <StatusBadge tone="open">No conflicts</StatusBadge>
            ))}
          {waiting.length > 0 && (
            <button type="button" onClick={onReview} className="inline-flex min-h-10 items-center gap-2 text-dense font-medium ui-hover:text-link max-tablet:min-h-11">
              {/* Every waiting proposal by its number, as the card and the week print them. The spaces
                  are for the button's name ("P1 P2 2 changes waiting"); flex layout drops them. */}
              <span className="inline-flex gap-1">
                {waiting.map((number, index) => (
                  <Fragment key={number}>
                    {index > 0 && " "}
                    <ProposalTag number={number} />
                  </Fragment>
                ))}
              </span>{" "}
              <span className="max-tablet:sr-only">
                {waiting.length} {pluralize(waiting.length, "change")} waiting
              </span>
            </button>
          )}
          {flags.scheduleAi && onAskAi !== null && (
            <Button variant="link" className="gap-1.5 max-tablet:hidden" aria-pressed={aiOpen} onClick={onAskAi}>
              <AiIcon size={16} />
              Ask AI
            </Button>
          )}
        </>
      }
    />
  );
}
