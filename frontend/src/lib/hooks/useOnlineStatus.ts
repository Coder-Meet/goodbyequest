import { onlineManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => onlineManager.subscribe(onChange);
const isOnline = () => onlineManager.isOnline();

/**
 * When the connection went, or null while online. Noted by a listener registered when this module
 * loads, so it runs before any component's and the moment is the change itself, whether or not a
 * component was on screen to see it.
 */
let offlineSince: Date | null = isOnline() ? null : new Date();
onlineManager.subscribe((online) => {
  offlineSince = online ? null : new Date();
});
const getOfflineSince = () => offlineSince;

/**
 * Whether the browser is online, as the query client sees it (it follows the browser's online and
 * offline events). Reading the query client's own signal means an offline notice and the pausing of
 * requests can never disagree (G-26).
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, isOnline, () => true);
}

/** When the connection went (the same signal as `useOnlineStatus`), or null while online. */
export function useOfflineSince(): Date | null {
  return useSyncExternalStore(subscribe, getOfflineSince, () => null);
}
