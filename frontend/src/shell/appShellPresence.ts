import { useLayoutEffect, useSyncExternalStore } from "react";

// Whether the app shell is on screen. The offline notice depends on it (G-26; DESIGN-SPEC f,
// States): inside the shell every page draws the offline strip under its own page head, so the
// app-wide fallback banner, which sits outside the router and cannot see the route, steps aside.

let mountedShells = 0;
const listeners = new Set<() => void>();

function setMounted(change: 1 | -1): void {
  mountedShells += change;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isMounted = () => mountedShells > 0;

/**
 * Called once by `AppShell`: marks the shell as on screen for as long as it is mounted. A layout
 * effect, so the fallback banner has stepped aside before the first paint.
 */
export function useMarkAppShellMounted(): void {
  useLayoutEffect(() => {
    setMounted(1);
    return () => setMounted(-1);
  }, []);
}

/** True while the app shell is on screen, wherever the caller sits in the tree. */
export function useAppShellMounted(): boolean {
  return useSyncExternalStore(subscribe, isMounted, () => false);
}
