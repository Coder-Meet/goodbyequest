import { createElement, type ReactNode, useMemo } from "react";
import { useStore } from "zustand";
import { type CourseSlot, type PlanPreferences, PlanPreferencesProvider } from "@/features/course-kit";
import { courseColoursStore } from "./stores/courseColoursStore";
import { scheduleUiStore } from "./stores/scheduleUiStore";

/**
 * What the Schedule page lends the rest of the app: the
 * schedule a student last had open in each term and the colour of each course, so the section rows
 * on Courses and a course page check clashes against the same plan and paint the same colours.
 * The shell mounts `SchedulePlanPreferences` once around `/app` (request to WP-04).
 */

const SLOTS: readonly CourseSlot[] = [1, 2, 3, 4, 5, 6, 7, 8];

function useSchedulePlanPreferences(): PlanPreferences {
  const lastActive = useStore(scheduleUiStore, (state) => state.lastActiveByTerm);
  const colours = useStore(courseColoursStore, (state) => state.colours);
  return useMemo(
    () => ({
      activeScheduleId: (termCode: string) => lastActive[termCode] ?? null,
      courseColour: (_scheduleId: number, courseId: string) => {
        const index = colours[courseId];
        return index === undefined ? undefined : SLOTS[index];
      },
    }),
    [lastActive, colours],
  );
}

export function SchedulePlanPreferences({ children }: { children: ReactNode }) {
  const value = useSchedulePlanPreferences();
  return createElement(PlanPreferencesProvider, { value, children });
}
