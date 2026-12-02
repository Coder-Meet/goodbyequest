import { AddIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { SectionPlanState } from "../lib/plan";
import { SWATCH_CLASS } from "../plan/courseColour";
import { useFocusAfterAction } from "../section/useFocusAfterAction";
import type { AddStart } from "./useAddToSchedule";

export interface ScheduleActionProps {
  plan: SectionPlanState;
  /** "CS 341 LEC 002", for the accessible names. */
  sectionName: string;
  adding: boolean;
  removing: boolean;
  /** Starts the add; says whether it asks in the dialog first or adds straight away. */
  onAdd: () => AddStart;
  onRemove: () => void;
  /** The row note the add would be warned by (a clash), read out with the button. */
  describedBy?: string;
}

/**
 * The schedule action of a section row (DESIGN-SPEC e, Section row): "+ Schedule", or, for a section
 * already in the active plan, the course's swatch, "In Plan A" and a quiet Remove that turns red only
 * when pointed at, so red keeps meaning full or conflict.
 */
export function ScheduleAction({ plan, sectionName, adding, removing, onAdd, onRemove, describedBy }: ScheduleActionProps) {
  // "Schedule" and "Remove" replace each other when they succeed; the keyboard's place goes along.
  // (After the dialog, the dialog itself hands focus back to the row.)
  const focus = useFocusAfterAction<HTMLButtonElement>(adding || removing);
  if (plan.kind === "planned") {
    return (
      <span className="inline-flex min-w-0 max-w-full items-center gap-2.5 max-tablet:flex-col max-tablet:items-end max-tablet:gap-0.5">
        {/*
          One line, however long the name (a 60-character one took four lines in the rehearsal): it
          gives way to an ellipsis, and is whole in the tooltip, the accessible text and Remove's name.
          On a phone the actions column is sized by its content, so the line is capped near the width
          of "+ Schedule", which it replaces.
        */}
        <span
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-dense font-medium max-tablet:max-w-[8.5rem] max-tablet:text-small"
          title={`In ${plan.scheduleName}`}
        >
          <i aria-hidden="true" className={cn("inline-block size-3 shrink-0", SWATCH_CLASS[plan.slot])} />
          <span className="min-w-0 truncate">In {plan.scheduleName}</span>
        </span>
        <Button
          ref={focus.ref}
          data-row-action=""
          variant="link"
          disabled={removing}
          aria-label={`Remove ${sectionName} from ${plan.scheduleName}`}
          onClick={() => {
            focus.arm();
            onRemove();
          }}
          className="text-dense text-foreground ui-hover:text-destructive ui-hover:[text-decoration-color:currentColor] max-tablet:min-h-7"
        >
          Remove
        </Button>
      </span>
    );
  }
  return (
    <Button
      ref={focus.ref}
      data-row-action=""
      variant="secondary"
      size="sm"
      pending={adding}
      aria-label={adding ? `Adding ${sectionName} to a schedule` : `Add ${sectionName} to a schedule`}
      aria-describedby={describedBy}
      onClick={() => {
        if (onAdd() === "adding") focus.arm();
      }}
      className="min-w-[104px] border-border ui-hover:border-input-hover"
    >
      {adding ? "Adding…" : (
        <>
          <AddIcon />
          Schedule
        </>
      )}
    </Button>
  );
}
