import { updateProposalCard } from "../../overlay/messageOverlayStore";
import type { AppliedRecord } from "../../overlay/messageOverlayStore";

/**
 * The applied states are what a card shows after the server answered; the specimen writes those
 * answers into the overlay store, as the card itself does after an apply.
 */
export function seedAppliedCards(now: number): void {
  const applied = (scheduleName: string, outcomes: AppliedRecord["outcomes"], overlaps: AppliedRecord["overlaps"] = []): AppliedRecord => ({
    at: now,
    scheduleId: 412,
    scheduleName,
    outcomes,
    overlaps,
  });
  const card = (key: string, record: AppliedRecord) =>
    updateProposalCard(`specimen:${key}`, () => ({ removed: [], dismissed: false, targetScheduleId: 412, applied: record }), now);

  card(
    "applied",
    applied("Plan A", [
      { row: 0, outcome: "applied", failure: null },
      { row: 1, outcome: "applied", failure: null },
    ]),
  );
  card(
    "partial",
    applied("Plan A", [
      { row: 0, outcome: "applied", failure: null },
      { row: 1, outcome: "failed", failure: "termMismatch" },
    ]),
  );
  card(
    "partial-not-saved",
    applied("Plan A", [
      { row: 0, outcome: "applied", failure: null },
      { row: 1, outcome: "failed", failure: "notSaved" },
    ]),
  );
  card(
    "conflict",
    applied(
      "Plan A",
      [
        { row: 0, outcome: "applied", failure: null },
        { row: 1, outcome: "applied", failure: null },
      ],
      [{ row: 1, between: [5999, 5646], other: "MATH 135 LEC 001", days: [5], time: { start: "13:30", end: "14:20" } }],
    ),
  );
  card("schedule-ai-applied", applied("Plan A", [{ row: 0, outcome: "applied", failure: null }]));
}
