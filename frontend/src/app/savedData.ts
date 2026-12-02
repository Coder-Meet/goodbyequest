import { safeSessionStorage, safeStorage } from "@/stores/storage";
import { reloadPage } from "./reload";

/** Every key whose value this app reads back starts with this. */
const APP_KEY_PREFIX = "gq:";

/**
 * Deletes what the app saved in this browser. It is the crash screen's way out (G-19): a render
 * error caused by a bad stored value would otherwise come back after every reload. Other keys on
 * the origin (Clerk's session, the theme) and everything on the server are left alone, and so are
 * the old app's keys (`coursematch-*`, `cm-*`): they were carried over once and are never read
 * again, and a rollback to the previous deployment needs them.
 */
export function resetSavedData(): void {
  for (const storage of [safeStorage, safeSessionStorage]) {
    for (const key of storage.keys()) {
      if (key.startsWith(APP_KEY_PREFIX)) storage.remove(key);
    }
  }
}

/** What the crash screens' "Reset saved data" does: a reload starts again without the bad value. */
export function resetSavedDataAndReload(): void {
  resetSavedData();
  reloadPage();
}
