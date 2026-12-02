import { z } from "zod";
import { useStore } from "zustand";
import { createUserStore } from "@/stores/createUserStore";

/**
 * Each schedule's Schedule AI conversation (`gq:<user>:schedule-ai`, map 5.6): the thread it is on
 * and the unsent draft. Keyed by schedule, so switching schedule switches conversation and a message
 * about schedule B never carries schedule A's thread (AI-09, BUG-12). Cleared at sign-out.
 */
export interface ScheduleConversation {
  threadId: number | null;
  draft: string;
}

interface ScheduleAiState {
  bySchedule: Record<string, ScheduleConversation>;
}

const EMPTY: ScheduleConversation = { threadId: null, draft: "" };

const conversationSchema = z.object({
  threadId: z.number().int().positive().nullable().catch(null),
  draft: z.string().max(10_000).catch(""),
});

const stateSchema: z.ZodType<ScheduleAiState, z.ZodTypeDef, unknown> = z.object({
  bySchedule: z.record(z.string(), conversationSchema.catch(EMPTY)).catch({}),
});

export const scheduleAiStore = createUserStore<ScheduleAiState>("schedule-ai", {
  version: 1,
  schema: stateSchema,
  initialState: { bySchedule: {} },
});

export function useScheduleConversation(scheduleId: number): ScheduleConversation {
  return useStore(scheduleAiStore, (state) => state.bySchedule[String(scheduleId)] ?? EMPTY);
}

export function updateScheduleConversation(scheduleId: number, update: Partial<ScheduleConversation>): void {
  scheduleAiStore.setState((state) => {
    const current = state.bySchedule[String(scheduleId)] ?? EMPTY;
    return { bySchedule: { ...state.bySchedule, [String(scheduleId)]: { ...current, ...update } } };
  });
}

/** A deleted schedule's conversation goes with it. */
export function forgetScheduleConversation(scheduleId: number): void {
  scheduleAiStore.setState((state) => ({
    bySchedule: Object.fromEntries(Object.entries(state.bySchedule).filter(([id]) => id !== String(scheduleId))),
  }));
}

/** Changes the draft from what is stored now, so text typed while a message was on its way is kept. */
export function updateDraft(scheduleId: number, update: (draft: string) => string): void {
  const current = scheduleAiStore.getState().bySchedule[String(scheduleId)] ?? EMPTY;
  updateScheduleConversation(scheduleId, { draft: update(current.draft) });
}
