import { afterEach, describe, expect, it, vi } from "vitest";
import { notify } from "@/lib/notify";
import { setStoreUser } from "@/stores/createUserStore";
import { lendNavigation, replayTour } from "./replay";
import { finishTour, tourStore } from "./tourStore";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("replayTour (TO-12)", () => {
  it("opens the tour on its first card, says so, and opens AI Chat through the navigation it was lent", () => {
    const info = vi.spyOn(notify, "info");
    const navigate = vi.fn();
    setStoreUser("user-a");
    tourStore.setState({ seen: true, step: 4 });
    const giveBack = lendNavigation(navigate);

    replayTour();

    expect(tourStore.getState()).toEqual({ seen: false, step: 0 });
    expect(info).toHaveBeenCalledWith("Starting tour…");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/app/chat");
    giveBack();
  });

  it("still reopens the tour with no app page on screen, which shows it with the next one", () => {
    const navigate = vi.fn();
    lendNavigation(navigate)();
    setStoreUser("user-a");
    finishTour();

    replayTour();

    expect(tourStore.getState().seen).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("is not cut off from a newer shell’s navigation when an older one gives its loan back", () => {
    const older = vi.fn();
    const newer = vi.fn();
    const giveBackOlder = lendNavigation(older);
    const giveBackNewer = lendNavigation(newer);
    giveBackOlder();

    replayTour();

    expect(older).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledExactlyOnceWith("/app/chat");
    giveBackNewer();
  });
});
