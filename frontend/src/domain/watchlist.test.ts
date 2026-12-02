import { describe, expect, it } from "vitest";
import { watchlistResponseSchema } from "@/api/schemas/watchlist";
import watchlist from "@/demo/fixtures/authed/watchlist.json";
import { alertState, normalizeWatchlistItem, withAlert } from "./watchlist";

const items = watchlistResponseSchema.parse(watchlist).map(normalizeWatchlistItem);

describe("normalizeWatchlistItem", () => {
  it("reads each item’s alert state (WL-12)", () => {
    expect(items.map((item) => [item.id, item.alert])).toEqual([
      [233, "armed"],
      [231, "armed"],
      [228, "off"],
      [219, "sent"],
    ]);
    expect(items[3]?.lastNotifiedAt).toEqual(new Date(Date.UTC(2026, 10, 12, 14, 3, 27, 918)));
  });

  it("derives the seat status from the numbers, not from the server’s label (WL-11)", () => {
    expect(items[0]?.section.seats.status).toBe("full");
    expect(items[3]?.section.seats.status).toBe("nearlyFull");
    const unknownSeats = watchlistResponseSchema.parse([{ ...watchlist[2], seats_current: 0, seats_capacity: 0, status: "available" }]);
    expect(unknownSeats.map(normalizeWatchlistItem)[0]?.section.seats.status).toBe("unknown");
  });

  it("normalises the section like every other page (Sec 81, online)", () => {
    expect(items[0]?.section).toMatchObject({ classNumber: 4904, label: "Sec 81", meeting: "online", instructor: null });
  });
});

describe("alert states", () => {
  it("treats an email already sent as its own state, only while the alert is off", () => {
    const sentAt = new Date();
    expect(alertState(true, sentAt)).toBe("armed");
    expect(alertState(false, sentAt)).toBe("sent");
    expect(alertState(false, null)).toBe("off");
  });

  it("predicts the server’s answer to a toggle (WL-14)", () => {
    const sent = items[3];
    if (sent === undefined) throw new Error("The fixture has no sent alert");
    expect(withAlert(sent, true)).toMatchObject({ alert: "armed", lastNotifiedAt: null });
    const armed = items[0];
    if (armed === undefined) throw new Error("The fixture has no armed alert");
    expect(withAlert(armed, false)).toMatchObject({ alert: "off" });
    expect(withAlert({ ...sent, alert: "armed" }, false)).toMatchObject({ alert: "sent" });
  });
});
