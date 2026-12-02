import { afterEach, describe, expect, it, vi } from "vitest";
import { resetUserStores, setStoreUser } from "@/stores/createUserStore";
import { finishTour, newAccountState, restartTour, showStep, tourStore } from "./tourStore";

const OLD_SEEN = "coursematch-tour-seen";
const OLD_STEP = "coursematch-tour-step";
/** Set on this browser once the old app's tour keys have gone to an account (`importOnce`). */
const CLAIMED = "gq-legacy-imported:tour";

const keyOf = (userId: string) => `gq:${userId}:tour`;
const stored = (userId: string): unknown => JSON.parse(window.localStorage.getItem(keyOf(userId)) ?? "null");
const store = (userId: string, state: unknown) =>
  window.localStorage.setItem(keyOf(userId), JSON.stringify({ version: 1, state, keepOnSignOut: true }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a new account (TO-01)", () => {
  it("meets the tour in every build; only Vitest starts it seen, so page tests are not covered by it", () => {
    expect(newAccountState("production")).toEqual({ seen: false, step: 0 });
    expect(newAccountState("demo")).toEqual({ seen: false, step: 0 });
    expect(newAccountState("development")).toEqual({ seen: false, step: 0 });
    expect(newAccountState("test")).toEqual({ seen: true, step: 0 });
  });
});

describe("per account", () => {
  it("keeps each account’s progress under its own key, and one account’s tour is not another’s", () => {
    setStoreUser("user-a");
    restartTour();
    showStep(3);
    expect(stored("user-a")).toMatchObject({ state: { seen: false, step: 3 } });

    setStoreUser("user-b");
    expect(tourStore.getState()).toEqual(newAccountState("test"));
    finishTour();

    setStoreUser("user-a");
    expect(tourStore.getState()).toEqual({ seen: false, step: 3 });
  });

  it("stays seen after a sign-out, so the tour never opens by itself again for that account (TO-06)", () => {
    setStoreUser("user-a");
    restartTour();
    finishTour();
    resetUserStores("user-a");
    expect(stored("user-a")).toMatchObject({ state: { seen: true, step: 0 } });
    setStoreUser("user-a");
    expect(tourStore.getState().seen).toBe(true);
  });
});

describe("closing the tour (TO-06)", () => {
  it("marks it seen on the card it closed on, and writes the old app’s keys so a rollback neither replays nor resumes it", () => {
    setStoreUser("user-a");
    // Written by the old app after a rollback, once this browser's first account had imported its keys.
    window.localStorage.setItem(OLD_STEP, "4");
    showStep(2);
    finishTour();
    expect(tourStore.getState()).toEqual({ seen: true, step: 2 });
    expect(stored("user-a")).toMatchObject({ state: { seen: true, step: 2 } });
    expect(window.localStorage.getItem(OLD_SEEN)).toBe("true");
    expect(window.localStorage.getItem(OLD_STEP)).toBeNull();
  });

  it("starts a replay at the first card", () => {
    setStoreUser("user-a");
    showStep(4);
    finishTour();
    restartTour();
    expect(tourStore.getState()).toEqual({ seen: false, step: 0 });
  });
});

describe("the old app’s keys (G-17)", () => {
  it("gives the first account the old browser-wide flag, and the next account its own tour", () => {
    window.localStorage.setItem(OLD_STEP, "3");
    setStoreUser("user-a");
    expect(tourStore.getState()).toEqual({ seen: false, step: 3 });
    // Left for a rollback to the old app.
    expect(window.localStorage.getItem(OLD_STEP)).toBe("3");
    expect(window.localStorage.getItem(CLAIMED)).not.toBeNull();

    // The flag the tour keeps writing for a rollback does not reach a second account.
    finishTour();
    setStoreUser("user-b");
    expect(tourStore.getState()).toEqual(newAccountState("test"));
  });

  it("keeps an existing user’s tour seen", () => {
    window.localStorage.setItem(OLD_SEEN, "true");
    setStoreUser("user-a");
    expect(tourStore.getState()).toEqual({ seen: true, step: 0 });
    expect(stored("user-a")).toMatchObject({ version: 1, state: { seen: true, step: 0 } });
  });

  it("is claimed by the first account even when the browser had nothing to inherit", () => {
    setStoreUser("user-a");
    expect(window.localStorage.getItem(CLAIMED)).not.toBeNull();
    window.localStorage.setItem(OLD_STEP, "2");
    setStoreUser("user-b");
    expect(tourStore.getState().step).toBe(0);
  });
});

describe("a stored step that is not a card (TO-14, BUG-59)", () => {
  it.each([
    ["2.5", "a fraction"],
    ["7", "past the last card"],
    ["-1", "below the first"],
    ["two", "not a number"],
  ])("starts at the first card for the old key holding %s (%s)", (value) => {
    window.localStorage.setItem(OLD_STEP, value);
    setStoreUser("user-a");
    expect(tourStore.getState()).toEqual({ seen: false, step: 0 });
  });

  it.each([2.5, 6, -1, "3", null])("starts at the first card for a stored step of %j, keeping whether it was seen", (step) => {
    store("user-a", { seen: false, step });
    setStoreUser("user-a");
    expect(tourStore.getState()).toEqual({ seen: false, step: 0 });
  });

  it("discards stored data that is not the tour’s, rather than crashing", () => {
    window.localStorage.setItem(keyOf("user-a"), "{not json");
    setStoreUser("user-a");
    expect(tourStore.getState()).toEqual(newAccountState("test"));
    expect(window.localStorage.getItem(keyOf("user-a"))).toBeNull();
  });

  it("keeps working in memory when the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(() => setStoreUser("user-a")).not.toThrow();
    restartTour();
    showStep(4);
    expect(() => finishTour()).not.toThrow();
    expect(tourStore.getState()).toEqual({ seen: true, step: 4 });
  });
});
