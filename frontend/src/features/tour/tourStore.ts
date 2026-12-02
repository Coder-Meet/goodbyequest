import { z } from "zod";
import { createUserStore } from "@/stores/createUserStore";
import { importLegacyTour, markLegacyTourSeen } from "@/stores/legacyMigration";
import { LAST_STEP } from "./tourLength";

interface TourState {
  /** Finished or dismissed: the tour does not open by itself again for this account (TO-06). */
  seen: boolean;
  /**
   * The card on show, 0 to 5, kept so that a reload resumes there (TO-08). Closing the tour leaves
   * it alone, so the card that animates out is the one that was closed; a replay starts at 0.
   */
  step: number;
}

/**
 * A stored step that is not a whole number from 0 to 5 (a hand-edited "2.5", a step from a longer
 * tour) starts the tour at the first card instead of discarding whether it was seen (TO-14).
 */
const tourStateSchema = z.object({
  seen: z.boolean(),
  step: z.number().int().min(0).max(LAST_STEP).catch(0),
});

/**
 * Where an account with nothing stored starts: the tour opens by itself (TO-01). Under Vitest, where
 * the tests of every page mount the shell, it starts seen, so that the modal card does not cover the
 * page a test is about; the tour's own tests open it. Vite writes the mode into every build as a
 * constant ("production", "demo"), so in a build new accounts always start unseen.
 */
export function newAccountState(mode: string): TourState {
  return { seen: mode === "test", step: 0 };
}

/**
 * The old app kept one "tour seen" flag for the whole browser, and the tour keeps writing it so that
 * a rollback does not show the old tour again. Read as it is, every account would inherit it, so the
 * first account to open the app after the upgrade takes it (G-17) and later accounts start on
 * their own.
 */
function importTourOfOldApp(): TourState | undefined {
  const legacy = importLegacyTour();
  // An out-of-range step is caught by the schema like a stored one.
  return legacy === null ? undefined : { seen: legacy.seen, step: legacy.step ?? 0 };
}

/** Per account (`gq:<userId>:tour`), and kept at sign-out: once seen, the tour stays seen. */
export const tourStore = createUserStore<TourState>("tour", {
  version: 1,
  schema: tourStateSchema,
  initialState: newAccountState(import.meta.env.MODE),
  importLegacy: importTourOfOldApp,
  keepOnSignOut: true,
});

export function showStep(step: number): void {
  tourStore.setState({ step });
}

/**
 * However the tour was closed, it does not open by itself again for this account (TO-06, TO-07).
 * The old app's keys say the same, so a rollback does not show its tour again or resume it.
 */
export function finishTour(): void {
  tourStore.setState({ seen: true });
  markLegacyTourSeen();
}

/** Opens the tour on its first card (TO-12). */
export function restartTour(): void {
  tourStore.setState({ seen: false, step: 0 });
}
