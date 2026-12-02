import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TourGroup } from "./TourGroup";

const { replayTour } = vi.hoisted(() => ({ replayTour: vi.fn<() => void>() }));
vi.mock("@/features/tour", () => ({ replayTour }));

describe("TourGroup (ST-15)", () => {
  it("says what the tour is and replays it from its first card through the tour’s own replayTour", async () => {
    const user = userEvent.setup();
    render(<TourGroup />);
    expect(screen.getByRole("region", { name: "Tour" })).toHaveTextContent("Six short cards over the app, starting on AI Chat. Skip any time.");

    await user.click(screen.getByRole("button", { name: "Replay tour" }));
    expect(replayTour).toHaveBeenCalledExactlyOnceWith();
  });
});
