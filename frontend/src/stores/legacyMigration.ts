import { importOnce, isRecord, markImported, readJson, TERM_CODE } from "./legacyRead";
import { safeStorage } from "./storage";

/**
 * Readers for what the app stored before the rebuild (commit 8247b2d; the live deployment, 6073588,
 * uses the same keys), so existing users keep their settings (G-17, FRONTEND-MAP 5.6). Old values
 * are validated by hand, field by field: they were written without a version or a schema, and
 * anything that does not fit is dropped.
 *
 * The `import…` readers are meant for a store's `importLegacy` option, which runs only when the
 * store has nothing saved yet. Each group goes to the first store that asks on the browser
 * (`importOnce`), and the old keys stay, so a rollback to the old app finds them. The term and the
 * finished tour are also written back in the old shape (`writeLegacyTerm`, `markLegacyTourSeen`).
 */

const KEYS = {
  chat: "coursematch-chat-storage",
  term: "coursematch-term",
  tourSeen: "coursematch-tour-seen",
  tourStep: "coursematch-tour-step",
} as const;

const TOUR_STEP = /^\d{1,2}$/;

/**
 * Deletes the old chat blob (`coursematch-chat-storage`): it held the last user's conversations,
 * drafts and thread ids under a key shared by every account (BUG-05), and nothing in it is
 * carried over. AuthContextProvider runs it when the app starts, for every visitor (G-17). The
 * conversations themselves are on the server, where the old app also reads them after a rollback.
 */
export function runLegacyMigration(): void {
  safeStorage.remove(KEYS.chat);
}

/**
 * The selected term from `coursematch-term` (`{"state":{"selectedTerm":"1261"},"version":0}`), if
 * it is a well-formed term code. Whether that term is still active is decided where the term is
 * resolved (G-12), which falls back and tells the user when it is not.
 */
export function importLegacyTerm(): string | null {
  return importOnce("term", () => {
    const stored = readJson(KEYS.term);
    const code = isRecord(stored) && isRecord(stored.state) ? stored.state.selectedTerm : undefined;
    return typeof code === "string" && TERM_CODE.test(code) ? code : null;
  });
}

/**
 * Writes the term in use here into the old app's key, in the old app's own shape, so a rollback
 * to the previous deployment opens on the same term. Without it the old app falls back to its
 * built-in Winter 2026, lists that term's schedules, and creates one there when it finds none.
 * The key now holds this app's copy, never an old choice, so no store imports it.
 */
export function writeLegacyTerm(code: string): void {
  markImported("term");
  safeStorage.setJson(KEYS.term, { state: { selectedTerm: code }, version: 0 });
}

export interface LegacyTour {
  seen: boolean;
  /** The step to resume at, as stored. The tour clamps it to the steps it has. */
  step: number | null;
}

/**
 * The tour's progress from `coursematch-tour-seen` (present means seen) and
 * `coursematch-tour-step`, for the first account on this browser (`importOnce`); null for every
 * later one, and when neither key exists. Both keys stay for a rollback.
 */
export function importLegacyTour(): LegacyTour | null {
  return importOnce("tour", () => {
    const seen = safeStorage.get(KEYS.tourSeen);
    const step = safeStorage.get(KEYS.tourStep);
    if (seen === null && step === null) return null;
    return { seen: seen !== null, step: step !== null && TOUR_STEP.test(step) ? Number(step) : null };
  });
}

/**
 * Finishes the old app's tour the way it did itself when a student closed it (the seen flag
 * written, the resume point removed), so a rollback to the previous deployment neither shows nor
 * resumes the tour for someone who has finished it here.
 */
export function markLegacyTourSeen(): void {
  safeStorage.set(KEYS.tourSeen, "true");
  safeStorage.remove(KEYS.tourStep);
}
