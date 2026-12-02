import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import type { Scenario } from "@/demo/scenarios";
import { renderWithProviders, type RenderWithProvidersResult } from "@/test/render";

/**
 * Helpers for the Schedule page's tests: the whole app on the demo backend, opened on the schedule
 * page with today pinned to 24 Nov 2026, so the page opens on Winter 2027's first week of classes
 * whenever the tests run.
 */

const TODAY = new Date(2026, 10, 24, 12, 0, 0);

/** Pins today's date for every test in the file (only Date: timers stay real). */
export function pinToday(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

export const PLAN_A = 412;
export const BACKUP = 418;

/**
 * Opens the schedule page and waits for the week of the open schedule. The first open in a test file
 * also compiles the lazy page and the AI kit, which takes several seconds when the whole suite runs
 * in parallel, hence the long wait.
 */
export async function openSchedule({ route = `/app/schedule?schedule=${PLAN_A}`, scenario }: { route?: string; scenario?: Scenario } = {}): Promise<RenderWithProvidersResult> {
  const page = renderWithProviders({ route, ...(scenario === undefined ? {} : { scenario }) });
  await screen.findByRole("button", { name: /^Schedule: / }, { timeout: 15_000 });
  return page;
}

/** The week (or day) on screen. */
export const week = () => screen.getByRole("group", { name: /, (week of|Mon|Tue|Wed|Thu|Fri|Sat|Sun)/ });

/** The side panel. */
export const panel = () => screen.getByRole("complementary", { name: / details$/ });

/** A panel section by its heading. */
export const section = (name: string | RegExp) => {
  const heading = within(panel()).getByRole("heading", { name });
  const region = heading.closest("section");
  if (region === null) throw new Error(`No section for ${String(name)}`);
  return region;
};

/** A promise the test resolves when it wants a held response to go. */
export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
