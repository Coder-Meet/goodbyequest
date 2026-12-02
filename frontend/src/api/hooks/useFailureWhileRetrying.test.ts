import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useFailureWhileRetrying } from "./useFailureWhileRetrying";

type Query = { error: Error | null; isFetching: boolean };

function track(initial: Query) {
  return renderHook((query: Query) => useFailureWhileRetrying(query), { initialProps: initial });
}

describe("useFailureWhileRetrying", () => {
  it("has no failure while a first load runs", () => {
    const { result } = track({ error: null, isFetching: true });
    expect(result.current).toEqual({ failure: null, retrying: false });
  });

  it("keeps the last failure, busy, while its retry runs, and gives it up once the retry has settled", () => {
    const timeout = new Error("timeout");
    const { result, rerender } = track({ error: timeout, isFetching: false });
    expect(result.current).toEqual({ failure: timeout, retrying: false });

    // TanStack Query 5 clears the error of a query with no data as soon as it fetches again.
    rerender({ error: null, isFetching: true });
    expect(result.current).toEqual({ failure: timeout, retrying: true });

    rerender({ error: null, isFetching: false });
    expect(result.current).toEqual({ failure: null, retrying: false });
  });

  it("forgets a failure once a retry succeeds, so a later background refetch shows none", () => {
    const timeout = new Error("timeout");
    const { result, rerender } = track({ error: timeout, isFetching: false });
    rerender({ error: null, isFetching: true });
    rerender({ error: null, isFetching: false });
    rerender({ error: null, isFetching: true });
    expect(result.current).toEqual({ failure: null, retrying: false });
  });

  it("shows the newest failure when a retry fails again", () => {
    const first = new Error("first");
    const second = new Error("second");
    const { result, rerender } = track({ error: first, isFetching: false });
    rerender({ error: null, isFetching: true });
    rerender({ error: second, isFetching: false });
    expect(result.current).toEqual({ failure: second, retrying: false });
    rerender({ error: null, isFetching: true });
    expect(result.current).toEqual({ failure: second, retrying: true });
  });

  it("reports a query that keeps its error while it fetches as retrying", () => {
    const failed = new Error("failed");
    const { result } = track({ error: failed, isFetching: true });
    expect(result.current).toEqual({ failure: failed, retrying: true });
  });
});
