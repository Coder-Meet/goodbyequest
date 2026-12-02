import { z } from "zod";
import { useStore } from "zustand";
import { createUserStore } from "@/stores/createUserStore";
import { importLegacyScheduleUi } from "@/stores/legacyScheduleMigration";
import { fromLegacyView, type StoredView, storedViewSchema, UNSET_VIEW } from "../lib/view";

/**
 * The Schedule page's own memory, per student (`gq:<user>:schedule-ui`, map 5.6): the schedule last
 * open in each term (SC-04), each schedule's view settings (SC-48) and the side panel's width
 * (SC-51). The date is never stored (SC-49). Cleared at sign-out.
 */
interface ScheduleUiState {
  lastActiveByTerm: Record<string, number>;
  views: Record<string, StoredView>;
  panelWidth: number | null;
}

export const PANEL_WIDTH = { initial: 344, min: 240, max: 600 } as const;

const scheduleId = z.number().int().positive();

/** Entries are read one by one: a bad one is dropped (or reset), never the whole memory (SC-50). */
const stateSchema: z.ZodType<ScheduleUiState, z.ZodTypeDef, unknown> = z.object({
  lastActiveByTerm: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((entries) =>
      Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, number] => scheduleId.safeParse(entry[1]).success)),
    ),
  views: z.record(z.string(), storedViewSchema).catch({}),
  panelWidth: z.number().int().min(PANEL_WIDTH.min).max(PANEL_WIDTH.max).nullable().catch(null),
});

export const scheduleUiStore = createUserStore<ScheduleUiState>("schedule-ui", {
  version: 1,
  schema: stateSchema,
  initialState: { lastActiveByTerm: {}, views: {}, panelWidth: null },
  // The old app's `cm-schedule-ui:*` keys: the first student to open the page after the upgrade
  // keeps their last schedules and view settings (G-17).
  importLegacy: () => {
    const legacy = importLegacyScheduleUi();
    if (legacy === null) return undefined;
    const views = Object.fromEntries(Object.entries(legacy.viewsBySchedule).map(([id, view]) => [id, fromLegacyView(view)]));
    return { lastActiveByTerm: legacy.lastActiveByTerm, views, panelWidth: null };
  },
});

export function rememberActiveSchedule(termCode: string, scheduleId: number): void {
  scheduleUiStore.setState((state) =>
    state.lastActiveByTerm[termCode] === scheduleId ? state : { lastActiveByTerm: { ...state.lastActiveByTerm, [termCode]: scheduleId } },
  );
}

export function useRememberedSchedule(termCode: string): number | null {
  return useStore(scheduleUiStore, (state) => state.lastActiveByTerm[termCode] ?? null);
}

/** A schedule's stored view settings; null until the student changes something. */
export function useViewSettings(scheduleId: number | null): StoredView | null {
  return useStore(scheduleUiStore, (state) => (scheduleId === null ? null : (state.views[String(scheduleId)] ?? null)));
}

export function saveViewSettings(scheduleId: number, update: (current: StoredView) => StoredView): void {
  scheduleUiStore.setState((state) => ({
    views: { ...state.views, [String(scheduleId)]: update(state.views[String(scheduleId)] ?? UNSET_VIEW) },
  }));
}

/** A deleted schedule's settings go with it. */
export function forgetSchedule(scheduleId: number): void {
  scheduleUiStore.setState((state) => ({
    views: Object.fromEntries(Object.entries(state.views).filter(([id]) => id !== String(scheduleId))),
  }));
}

export function usePanelWidth(): number | null {
  return useStore(scheduleUiStore, (state) => state.panelWidth);
}

export function savePanelWidth(width: number): void {
  scheduleUiStore.setState({ panelWidth: Math.round(width) });
}
