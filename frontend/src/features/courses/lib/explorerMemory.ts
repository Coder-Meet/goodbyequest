import type { ViewAnchor } from "./scrollRoot";

/**
 * Where the explorer was in each history entry, so Back from a course puts the list back as it was
 * (CO-19): how far it was scrolled, which row was at the top of the view, and which courses had all
 * their sections open. The results themselves come back from the query cache. Kept in memory for the
 * life of the tab, like the browser's own history; a reload starts at the top.
 */
export interface ExplorerSnapshot {
  scrollTop: number;
  /** Put back after the scroll, so a row above that is now taller or shorter cannot move the view. */
  anchor: ViewAnchor | null;
  /** Course ids whose section lists were open (CO-28). */
  expanded: readonly string[];
}

/** Enough for any Back a student will press; the oldest entries go first. */
const MAX_ENTRIES = 25;

const snapshots = new Map<string, ExplorerSnapshot>();

/** Keyed by React Router's `location.key`, which names one history entry. */
export function rememberExplorer(entryKey: string, snapshot: ExplorerSnapshot): void {
  snapshots.delete(entryKey);
  snapshots.set(entryKey, snapshot);
  for (const oldest of snapshots.keys()) {
    if (snapshots.size <= MAX_ENTRIES) break;
    snapshots.delete(oldest);
  }
}

export function recallExplorer(entryKey: string): ExplorerSnapshot | undefined {
  return snapshots.get(entryKey);
}

/**
 * Forgets every place. A real tab never needs this (its history entries have their own keys), but a
 * test opens many apps in one module, each starting on an entry called "default".
 */
export function forgetExplorerPlaces(): void {
  snapshots.clear();
}
