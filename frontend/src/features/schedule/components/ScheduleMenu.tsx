import { useMemo } from "react";
import { ChevronDownIcon } from "@/components/common/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Schedule } from "@/domain/schedule";
import { planConflicts } from "@/features/course-kit";
import { plural } from "@/lib/format";

export interface ScheduleMenuProps {
  schedules: readonly Schedule[];
  active: Schedule | null;
  termLabel: string;
  onSelect: (scheduleId: number) => void;
  onNew: () => void;
  onRename: () => void;
  onDelete: () => void;
}

/** "7 sections · 1 conflict" under a schedule's name. */
function summary(schedule: Schedule): string {
  const conflicts = planConflicts(schedule.entries.map((entry) => entry.section)).length;
  return [plural(schedule.entries.length, "section"), conflicts === 0 ? null : plural(conflicts, "conflict")].filter((part): part is string => part !== null).join(" · ");
}

/**
 * The schedule picker (SC-06 to SC-08, SC-13, SC-14; spec f `?state=menu`): the term's schedules as
 * whole rows with their size, the open one checked, then New, Rename and Delete, each a visible
 * row (no hover-only controls). Escape and a click outside close it.
 */
export function ScheduleMenu({ schedules, active, termLabel, onSelect, onNew, onRename, onDelete }: ScheduleMenuProps) {
  const rows = useMemo(() => schedules.map((schedule) => ({ schedule, summary: summary(schedule) })), [schedules]);
  if (active === null) {
    return (
      <span className="inline-flex min-h-10 items-center gap-1.5 text-[0.9375rem] font-medium text-muted-foreground" aria-label="Schedule: none open">
        No schedule
      </span>
    );
  }
  return (
    <DropdownMenu>
      {/* A long name is cut short with an ellipsis rather than push the page sideways on a phone
          (ruling B); the whole name stays in the button's name and in its tooltip, and the menu
          prints it in full. */}
      <DropdownMenuTrigger
        title={active.name}
        className="inline-flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded text-[0.9375rem] font-medium text-foreground ui-hover:text-link max-tablet:min-h-11"
      >
        <span className="sr-only">Schedule: </span>
        <span className="min-w-0 truncate">{active.name}</span>
        <ChevronDownIcon size={16} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[280px]">
        <DropdownMenuLabel>{termLabel}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(active.id)} onValueChange={(value) => onSelect(Number(value))}>
          {rows.map(({ schedule, summary: line }) => (
            <DropdownMenuRadioItem key={schedule.id} value={String(schedule.id)} className="grid min-h-11 grid-cols-1 content-center gap-0.5 py-1">
              <span>{schedule.name}</span>
              <span className="text-small text-muted-foreground">{line}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onNew}>New schedule</DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}>Rename {active.name}</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Delete {active.name}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
