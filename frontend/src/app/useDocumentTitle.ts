import { useEffect, useSyncExternalStore } from "react";

/**
 * The tab title a page gave, and which call gave it. One slot, not a stack: only a route's page
 * calls `useDocumentTitle`, and one page is shown at a time. A call clears the slot only while it
 * still holds it, so a page that leaves after the next page has named the tab cannot wipe the new
 * title.
 */
let slot: { title: string } | null = null;
const listeners = new Set<() => void>();

function setSlot(next: { title: string } | null): void {
  slot = next;
  for (const listener of listeners) listener();
}

function claim(title: string): () => void {
  const entry = { title };
  setSlot(entry);
  return () => {
    if (slot === entry) setSlot(null);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const currentOverride = (): string | null => slot?.title ?? null;

/**
 * Names the browser tab more precisely than the route's own title, for example with a course's
 * name or a professor's. Pass null while the name is not known; the route's title shows meanwhile.
 * Only the text is given: " · GoodbyeQuest" is added. Call it from the route's page component
 * only; if two components did, the most recent call would win.
 */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => (title === null ? undefined : claim(title)), [title]);
}

/** The title the shown page gave, if any. Read by `DocumentTitle`. */
export function useDocumentTitleOverride(): string | null {
  return useSyncExternalStore(subscribe, currentOverride);
}
