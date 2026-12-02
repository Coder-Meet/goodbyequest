import { routes } from "@/app/routes";
import { notify } from "@/lib/notify";
import { restartTour } from "./tourStore";

type Navigate = (to: string) => void;

/** The router's navigation, lent by the mounted tour. Null while no app page is on screen. */
let shellNavigate: Navigate | null = null;

/**
 * The mounted tour lends `replayTour` the router's navigation, which a plain function cannot reach
 * on its own. Returns the call that takes it back; a later loan is not cut off by an earlier one.
 */
export function lendNavigation(navigate: Navigate): () => void {
  shellNavigate = navigate;
  return () => {
    if (shellNavigate === navigate) shellNavigate = null;
  };
}

/**
 * "Replay tour" in Settings (TO-12, ST-15): the tour opens again on its first card at once, a toast
 * says so, and AI Chat opens behind it, where the tour starts. The caller adds no toast or
 * navigation of its own. Without an app page on screen the tour opens with the next one.
 */
export function replayTour(): void {
  restartTour();
  notify.info("Starting tour…");
  shellNavigate?.(routes.chat());
}
