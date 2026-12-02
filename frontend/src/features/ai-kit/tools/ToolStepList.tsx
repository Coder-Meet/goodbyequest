import type { ComponentType } from "react";
import {
  CheckIcon,
  ClockIcon,
  CoursesIcon,
  type IconProps,
  InfoIcon,
  MonthIcon,
  RefreshIcon,
  ScheduleIcon,
  SearchIcon,
  UserIcon,
} from "@/components/common/icons";
import type { ToolCall } from "@/domain";
import { cn } from "@/lib/cn";
import { type ToolIcon, toolSteps } from "./toolDisplay";

const ICONS: Record<ToolIcon, ComponentType<IconProps>> = {
  search: SearchIcon,
  courses: CoursesIcon,
  schedule: ScheduleIcon,
  user: UserIcon,
  refresh: RefreshIcon,
  clock: ClockIcon,
  month: MonthIcon,
  info: InfoIcon,
  check: CheckIcon,
};

export interface ToolStepListProps {
  calls: readonly ToolCall[];
  /** Names the list for screen readers. */
  label?: string;
  className?: string;
}

/**
 * The lookups an answer used, under the reply (CH-13, CH-41; spec e Message): 12px lines in the
 * secondary ink on the reply's own line height, each with its 16px icon, after a hairline. Nothing
 * when the AI used no tool.
 */
export function ToolStepList({ calls, label = "What the advisor looked up", className }: ToolStepListProps) {
  const steps = toolSteps(calls);
  if (steps.length === 0) return null;
  return (
    <ul aria-label={label} className={cn("grid gap-1 border-t border-border pt-2", className)}>
      {steps.map((step) => {
        const Icon = ICONS[step.icon];
        return (
          <li key={step.label} className="flex items-center gap-2 text-small leading-[inherit] text-muted-foreground">
            <Icon size={16} />
            {step.label}
          </li>
        );
      })}
    </ul>
  );
}
