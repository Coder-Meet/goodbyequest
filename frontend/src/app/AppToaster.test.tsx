import { act, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { notify } from "@/lib/notify";
import { AppToaster } from "./AppToaster";

/** A schedule the test fires by hand. */
function manualSchedule() {
  const handle = { start: (): void => undefined, cancelled: false };
  const schedule = (start: () => void) => {
    handle.start = start;
    return () => {
      handle.cancelled = true;
    };
  };
  return { handle, schedule };
}

const toastList = () => document.querySelector("[data-sonner-toaster]");
/** Sonner's live region, there from its first render; the toast list appears only with a toast. */
const sonnerRegion = () => screen.queryByRole("region", { name: /^Notifications/ });

// Loaded once up front, so a toaster that mounted too early would be on screen well within the wait below.
beforeAll(async () => {
  await import("@/components/ui/sonner");
});

describe("AppToaster (G-18)", () => {
  it("loads no toaster before the first paint, then shows the toasts asked for while it waited", async () => {
    const { handle, schedule } = manualSchedule();
    const view = render(<AppToaster schedule={schedule} />);
    notify.success("Saved before the toaster loaded");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(sonnerRegion()).toBeNull();

    act(() => handle.start());

    expect(await screen.findByText("Saved before the toaster loaded")).toBeInTheDocument();
    expect(toastList()).toMatchObject({ dataset: { xPosition: "center", yPosition: "top" } });
    view.unmount();
  });

  it("shows a toast asked for after it has mounted", async () => {
    const { handle, schedule } = manualSchedule();
    const view = render(<AppToaster schedule={schedule} />);
    act(() => handle.start());
    await vi.waitFor(() => expect(sonnerRegion()).not.toBeNull());

    act(() => notify.info("Your term was set to Spring 2027"));

    expect(await screen.findByText("Your term was set to Spring 2027")).toBeInTheDocument();
    view.unmount();
  });

  it("cancels the wait when it unmounts first", () => {
    const { handle, schedule } = manualSchedule();
    render(<AppToaster schedule={schedule} />).unmount();
    expect(handle.cancelled).toBe(true);
  });
});
