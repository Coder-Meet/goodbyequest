import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppliedWhen } from "./useAppliedWhen";

afterEach(() => {
  vi.useRealTimers();
});

describe("useAppliedWhen", () => {
  it("says 'just now' for a minute, then the time it happened, without anything else re-rendering the card", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 24, 10, 23, 30));
    const at = Date.now();
    const { result } = renderHook(() => useAppliedWhen(at));
    expect(result.current).toBe("just now");
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(result.current).toBe("just now");
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe("at 10:23");
  });
});
