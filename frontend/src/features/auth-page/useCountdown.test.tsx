import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatCountdown, useSecondsLeft } from "./useCountdown";

/** Lets time pass a second at a time, with React rendering after each, as it does in a browser. */
function passSeconds(seconds: number) {
  for (let second = 0; second < seconds; second += 1) {
    act(() => {
      vi.advanceTimersByTime(1000);
    });
  }
}

describe("useSecondsLeft", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2027-01-11T15:24:00.000Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts whole seconds down to 0 as time passes, and stops there", () => {
    const deadline = Date.now() + 30_000;
    const { result } = renderHook(() => useSecondsLeft(deadline));
    expect(result.current).toBe(30);

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current).toBe(30);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(29);
    passSeconds(23);
    expect(result.current).toBe(6);
    passSeconds(6);
    expect(result.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("changes on the second even when it starts between two", () => {
    const deadline = Date.now() + 2_500;
    const { result } = renderHook(() => useSecondsLeft(deadline));
    expect(result.current).toBe(3);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe(2);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(1);
  });

  it.each([
    [2_400, 3],
    [2_600, 3],
    [400, 1],
    [1, 1],
  ])("rounds %i ms left up to %i, so it is never 0 while time is left", (left, seconds) => {
    const deadline = Date.now() + left;
    const { result } = renderHook(() => useSecondsLeft(deadline));
    expect(result.current).toBe(seconds);
  });

  it("reaches 0 exactly at the deadline, not before", () => {
    const deadline = Date.now() + 400;
    const { result } = renderHook(() => useSecondsLeft(deadline));
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(result.current).toBe(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(0);
  });

  it("is 0 for a deadline already past, with no timer left running", () => {
    const { result } = renderHook(() => useSecondsLeft(Date.now() - 1));
    expect(result.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops its timer when unmounted", () => {
    const { unmount } = renderHook(() => useSecondsLeft(Date.now() + 30_000));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("formatCountdown", () => {
  it.each([
    [30, "0:30"],
    [24, "0:24"],
    [5, "0:05"],
    [0, "0:00"],
    [65, "1:05"],
  ])("prints %i seconds as %s", (seconds, printed) => {
    expect(formatCountdown(seconds)).toBe(printed);
  });
});
