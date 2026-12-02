import { useSyncExternalStore } from "react";

/**
 * The section a student is pointing at or has focused in the sections table, so the header's meeting
 * field can light that section's hours (DESIGN-SPEC h: "course section row → its hours in the header
 * field"). A small store rather than page state, so pointing at a row redraws the field only.
 */
export interface SectionHighlight {
  current: () => number | null;
  set: (classNumber: number | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createSectionHighlight(): SectionHighlight {
  let current: number | null = null;
  const listeners = new Set<() => void>();
  return {
    current: () => current,
    set(classNumber) {
      if (classNumber === current) return;
      current = classNumber;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useHighlightedSection(highlight: SectionHighlight): number | null {
  return useSyncExternalStore(highlight.subscribe, highlight.current);
}
