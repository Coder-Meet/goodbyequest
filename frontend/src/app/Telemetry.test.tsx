import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { afterFirstPaint } from "./afterFirstPaint";
import { Telemetry } from "./Telemetry";

const analyticsRender = vi.hoisted(() => ({ fail: false }));

vi.mock("@vercel/analytics/react", () => ({
  Analytics: () => {
    if (analyticsRender.fail) throw new Error("Analytics could not start");
    return <div data-testid="vercel-analytics" />;
  },
}));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => <div data-testid="vercel-speed-insights" /> }));

afterEach(() => {
  analyticsRender.fail = false;
  vi.useRealTimers();
});

/** A schedule the test fires by hand. */
function manualSchedule() {
  const schedule = { start: (): void => undefined, cancelled: false };
  return {
    schedule,
    run: (start: () => void) => {
      schedule.start = start;
      return () => {
        schedule.cancelled = true;
      };
    },
  };
}

describe("Telemetry (G-05)", () => {
  it("loads nothing until it is told the first paint has happened, then mounts Analytics and Speed Insights", async () => {
    const { schedule, run } = manualSchedule();
    render(<Telemetry schedule={run} />);
    // Long enough for the (mocked) chunks to have loaded, had anything asked for them.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByTestId("vercel-analytics")).not.toBeInTheDocument();

    act(() => schedule.start());

    expect(await screen.findByTestId("vercel-analytics")).toBeInTheDocument();
    expect(screen.getByTestId("vercel-speed-insights")).toBeInTheDocument();
  });

  it("cancels the wait when it unmounts first", () => {
    const { schedule, run } = manualSchedule();
    const view = render(<Telemetry schedule={run} />);
    view.unmount();
    expect(schedule.cancelled).toBe(true);
  });

  it("switches itself off, without taking the page down, when analytics fails", async () => {
    analyticsRender.fail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { schedule, run } = manualSchedule();
    render(
      <>
        <p>The page</p>
        <Telemetry schedule={run} />
      </>,
    );

    act(() => schedule.start());

    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("Analytics failed and was switched off", expect.any(Error)));
    expect(screen.getByText("The page")).toBeVisible();
    expect(screen.queryByTestId("vercel-speed-insights")).not.toBeInTheDocument();
  });
});

describe("afterFirstPaint", () => {
  it("runs the callback after the next animation frame, not before", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
    const callback = vi.fn();
    afterFirstPaint(callback);

    vi.advanceTimersByTime(1);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    // A zero timeout set while timers are running is due one millisecond later.
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("never runs a cancelled callback", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
    const callback = vi.fn();
    afterFirstPaint(callback)();

    vi.advanceTimersToNextFrame();
    vi.runAllTimers();
    expect(callback).not.toHaveBeenCalled();
  });
});
