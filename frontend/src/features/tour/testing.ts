import { screen } from "@testing-library/react";
import { vi } from "vitest";
import { DEMO_USER } from "@/demo/demoSession";
import { renderWithProviders } from "@/test/render";
import type { Box } from "./navigationLayout";

/** The six cards' titles, in order. Each card's dialog is named by its title. */
export const TOUR_TITLES = ["Plan here, enrol on Quest", "AI course advisor", "Schedule builder", "Course explorer", "Watchlist and alerts", "Terms"] as const;

export const tourKey = (userId: string = DEMO_USER.id) => `gq:${userId}:tour`;

/** What a previous visit left for the account. Vitest starts new accounts with the tour seen. */
export function storeTour(state: { seen: boolean; step: unknown }, userId: string = DEMO_USER.id): void {
  window.localStorage.setItem(tourKey(userId), JSON.stringify({ version: 1, state, keepOnSignOut: true }));
}

/** Mounts the app on `route` for an account that left the tour open on `step`. */
export function openTourAt(route: string, step = 0) {
  storeTour({ seen: false, step });
  return renderWithProviders({ route });
}

export const findTourCard = (title: string) => screen.findByRole("dialog", { name: title });

/** jsdom lays nothing out, so each element is told where it is drawn. Display: none draws a zero box. */
export function drawAt(element: Element, { top, left, width, height }: Box): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    top,
    left,
    width,
    height,
    x: left,
    y: top,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  });
}
