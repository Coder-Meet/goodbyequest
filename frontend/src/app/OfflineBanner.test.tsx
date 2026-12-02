import { onlineManager, useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiProvider } from "@/api/ApiProvider";
import { createQueryClient } from "@/api/queryClient";
import { useMarkAppShellMounted } from "@/shell/appShellPresence";
import { OfflineBanner } from "./OfflineBanner";

const PAUSES = /Search, seat counts and chat pause until you’re back\./;

afterEach(() => {
  act(() => onlineManager.setOnline(true));
});

/** Stands in for the app shell: on screen while mounted. */
function ShellOnScreen() {
  useMarkAppShellMounted();
  return null;
}

describe("OfflineBanner (G-26)", () => {
  it("appears when the browser goes offline, says what pauses, and goes away when it is back", () => {
    render(<OfflineBanner />);
    expect(screen.queryByText(PAUSES)).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByText(PAUSES)).toHaveTextContent("You’re offline. Search, seat counts and chat pause until you’re back.");
    expect(screen.getByText(PAUSES)).toBeVisible();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.queryByText(PAUSES)).not.toBeInTheDocument();
  });

  it("speaks from a live region that is there before the message, so screen readers announce it", () => {
    render(<OfflineBanner />);
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();

    act(() => onlineManager.setOnline(false));
    expect(region).toHaveTextContent(PAUSES);
  });

  it("steps aside while the app shell is on screen, where each page draws the strip under its own head", () => {
    act(() => onlineManager.setOnline(false));
    const shell = render(<ShellOnScreen />);
    render(<OfflineBanner />);

    expect(screen.queryByText(PAUSES)).not.toBeInTheDocument();

    shell.unmount();
    expect(screen.getByText(PAUSES)).toBeVisible();
  });
});

describe("requests while offline (G-26)", () => {
  function Courses({ load }: { load: () => Promise<string> }) {
    const query = useQuery({ queryKey: ["courses", "search"], queryFn: load });
    return <p>{query.fetchStatus === "paused" ? "waiting" : (query.data ?? query.status)}</p>;
  }

  it("pause instead of failing, and go out once the connection is back", async () => {
    act(() => onlineManager.setOnline(false));
    const load = vi.fn(() => Promise.resolve("CS 135"));
    render(
      <ApiProvider queryClient={createQueryClient()}>
        <Courses load={load} />
      </ApiProvider>,
    );

    expect(screen.getByText("waiting")).toBeVisible();
    expect(load).not.toHaveBeenCalled();

    act(() => onlineManager.setOnline(true));
    expect(await screen.findByText("CS 135")).toBeVisible();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
