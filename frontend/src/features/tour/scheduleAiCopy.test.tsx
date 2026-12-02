import { describe, expect, it, vi } from "vitest";
import { findTourCard, openTourAt, TOUR_TITLES } from "./testing";

/** The flag as the app reads it, set per test (map 7 L11: the tour names Schedule AI only while it is on). */
const flags = vi.hoisted(() => ({ scheduleAi: false }));
vi.mock("@/config/flags", () => ({ flags }));

describe("the Schedule card (TO-16, map 7 L11)", () => {
  it("offers Schedule AI while the flag is on", async () => {
    flags.scheduleAi = true;
    openTourAt("/app/schedule", 2);
    expect(await findTourCard(TOUR_TITLES[2])).toHaveAccessibleDescription(
      "Lay out your week, let Schedule AI propose changes for you to approve, export to your calendar, and see walking times between back-to-back classes.",
    );
  });

  it("does not mention Schedule AI while the flag is off", async () => {
    flags.scheduleAi = false;
    openTourAt("/app/schedule", 2);
    expect(await findTourCard(TOUR_TITLES[2])).toHaveAccessibleDescription(
      "Lay out your week, export it to your calendar, and see walking times between back-to-back classes.",
    );
  });
});
