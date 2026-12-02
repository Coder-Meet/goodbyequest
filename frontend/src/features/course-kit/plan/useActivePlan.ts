import type { UseQueryResult } from "@tanstack/react-query";
import { createContext, createElement, type ReactNode, useContext, useMemo } from "react";
import { type ApiError, type Term, useSchedules } from "@/api";
import type { Schedule } from "@/domain/schedule";
import { type ActivePlan, type CourseSlot, toActivePlan } from "../lib/plan";

/**
 * What the Schedule page knows and the kit does not: which schedule the student last had open in a
 * term, and the colours they picked for courses. Whoever owns those (the Schedule page's store) can
 * provide them once around the app; without a provider the newest schedule is the active one and
 * colours follow the order courses were added.
 */
export interface PlanPreferences {
  activeScheduleId: (termCode: string) => number | null;
  courseColour?: (scheduleId: number, courseId: string) => CourseSlot | undefined;
}

const noPreferences: PlanPreferences = { activeScheduleId: () => null };

const PlanPreferencesContext = createContext<PlanPreferences>(noPreferences);

export function PlanPreferencesProvider({ value, children }: { value: PlanPreferences; children: ReactNode }) {
  return createElement(PlanPreferencesContext.Provider, { value }, children);
}

/** The remembered schedule when it is still in the term's list, otherwise the newest (the list's first). */
function pickActiveSchedule(schedules: readonly Schedule[], rememberedId: number | null): Schedule | null {
  return schedules.find((schedule) => schedule.id === rememberedId) ?? schedules[0] ?? null;
}

export interface ActivePlanResult {
  /** The term's schedules, shared with the Schedule page (one request, AS-12). */
  schedules: UseQueryResult<Schedule[], ApiError>;
  /** Null while loading, on error, and when the term has no schedule yet. */
  plan: ActivePlan | null;
}

/** The schedule section rows are checked against, with its sections, numbered conflicts and colours. */
export function useActivePlan(term: Term): ActivePlanResult {
  const schedules = useSchedules(term.code);
  const preferences = useContext(PlanPreferencesContext);
  const rememberedId = preferences.activeScheduleId(term.code);
  const { courseColour } = preferences;
  const active = schedules.data === undefined ? null : pickActiveSchedule(schedules.data, rememberedId);
  const plan = useMemo(
    () => (active === null ? null : toActivePlan(active, courseColour === undefined ? undefined : (courseId) => courseColour(active.id, courseId))),
    [active, courseColour],
  );
  return { schedules, plan };
}
