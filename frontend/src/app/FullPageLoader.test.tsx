import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FullPageLoader, SLOW_LOAD_MS } from "./FullPageLoader";
import { LoaderFrameContext, type LoaderFrameProps } from "./loaderFrame";
import { reloadPage } from "./reload";

vi.mock("./reload", () => ({ reloadPage: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const SLOW_MESSAGE =
  "Still loading after 10 seconds. The connection may be slow, or a browser extension may be blocking part of GoodbyeQuest.";

describe("FullPageLoader (SH-01, SH-02, BUG-28)", () => {
  it("says what is loading, with nothing to press, for the first 10 seconds", () => {
    render(<FullPageLoader />);
    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS - 1);
    });

    expect(screen.getByRole("status")).toHaveTextContent(/^Loading…$/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("after 10 seconds says what may be wrong and offers Retry instead of loading forever", () => {
    expect(SLOW_LOAD_MS).toBe(10_000);
    const onRetry = vi.fn();
    render(<FullPageLoader onRetry={onRetry} />);
    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(SLOW_MESSAGE);
    // The line keeps saying what it waits for.
    expect(screen.getByRole("status")).toHaveTextContent(/^Loading…$/);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("reloads the page on Retry by default", () => {
    render(<FullPageLoader />);
    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS);
    });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("stops its timer when it goes away", () => {
    const view = render(<FullPageLoader />);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("draws the frame it is given instead, telling it when the wait turns slow and what Retry does", () => {
    const frames: LoaderFrameProps[] = [];
    function Frame(props: LoaderFrameProps) {
      frames.push(props);
      return <p>Framed loader</p>;
    }
    const onRetry = vi.fn();
    render(
      <LoaderFrameContext.Provider value={Frame}>
        <FullPageLoader onRetry={onRetry} />
      </LoaderFrameContext.Provider>,
    );
    expect(screen.getByText("Framed loader")).toBeVisible();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(frames.at(-1)).toEqual({ slow: false, onRetry });

    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS);
    });

    expect(frames.at(-1)).toEqual({ slow: true, onRetry });
  });
});
