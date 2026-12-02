import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, userMessage } from "@/api/errors";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmptyState } from "./EmptyState";
import { ErrorPanel, ErrorState } from "./ErrorState";
import { OfflineBanner, OfflineStrip } from "./OfflineBanner";
import { QueryBoundary, type QueryLike } from "./QueryBoundary";
import { PageSkeleton, SkeletonRows } from "./Skeletons";
import { LoadingLine } from "./Stepper";

describe("loading", () => {
  it("names what is loading, politely, beside the stepper (never a spinner)", () => {
    render(<LoadingLine>Loading sections…</LoadingLine>);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading sections…");
    expect(status.querySelector(".stepper")).toHaveAttribute("aria-hidden", "true");
  });

  it("draws still ruled rows under the ink rule, and the words", () => {
    const { container } = render(<SkeletonRows rows={4} label="Loading your watchlist…" />);
    expect(container.querySelectorAll(".skeleton-pulse")).toHaveLength(12);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your watchlist…");
  });

  it("gives a loading page a head, then its sentence, then the rows (states.html#loader)", () => {
    const { container } = render(<PageSkeleton label="Checking your sign-in…" rows={2} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Checking your sign-in…");
    const bars = [...container.querySelectorAll(".skeleton-pulse")];
    // The head's bar, then three bars a row.
    expect(bars).toHaveLength(1 + 2 * 3);
    const [headBar, ...rowBars] = bars;
    expect(headBar?.compareDocumentPosition(status)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    for (const bar of rowBars) expect(status.compareDocumentPosition(bar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe("EmptyState", () => {
  it("is one sentence and one action, with the structure faded behind it", () => {
    render(
      <EmptyState title="Your watchlist is empty." action={<button type="button">Browse courses</button>} ghost={<div>ghost row</div>}>
        Full sections get a Watch button on their course page.
      </EmptyState>,
    );
    expect(screen.getByText("Your watchlist is empty.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse courses" })).toBeInTheDocument();
    expect(screen.getByText("ghost row").parentElement).toHaveAttribute("aria-hidden", "true");
  });
});

describe("ErrorState", () => {
  it("announces what happened in place, with Retry", async () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Couldn’t refresh seats. Showing seats from 15:22." onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t refresh seats. Showing seats from 15:22.");
    // "↻ Retry", as the design's error states draw it.
    expect(screen.getByRole("button", { name: "Retry" }).querySelector('svg[data-icon="refresh"]')).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps Retry busy while it runs, with the stepper in the icon’s place", () => {
    render(<ErrorState message="Couldn’t load sections." onRetry={() => undefined} retrying />);
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(retry.querySelector('svg[data-icon="refresh"]')).toBeNull();
  });
});

describe("ErrorPanel", () => {
  it("titles the failure, says what still works, offers the actions and folds the details", async () => {
    render(
      <ErrorPanel title="Courses didn’t load." details="ApiError: timeout" actions={<button type="button">Try again</button>}>
        Nothing you saved is affected.
      </ErrorPanel>,
    );
    expect(screen.getByRole("heading", { name: "Courses didn’t load." })).toBeInTheDocument();
    expect(screen.getByText("ApiError: timeout")).not.toBeVisible();
    await userEvent.click(screen.getByText("Error details"));
    expect(screen.getByText("ApiError: timeout")).toBeVisible();
  });

  it("sets a course code in its title in mono, as every code in a sentence (spec d.1)", () => {
    render(<ErrorPanel title="CS 135 didn’t load.">Nothing you saved is affected.</ErrorPanel>);
    expect(screen.getByRole("heading", { name: "CS 135 didn’t load." })).toBeInTheDocument();
    expect(screen.getByText("CS 135")).toHaveClass("cx");
  });
});

describe("QueryBoundary (every outcome drawn; BUG-11)", () => {
  const refetch = vi.fn();
  const renderQuery = (query: QueryLike<string[]>, extra: { notFound?: string } = {}) =>
    render(
      <QueryBoundary
        query={query}
        loading={<p>Loading courses…</p>}
        isEmpty={(courses) => courses.length === 0}
        empty={<p>No courses found.</p>}
        notFound={extra.notFound === undefined ? undefined : <p>{extra.notFound}</p>}
        errorMessage={(problem) => `Couldn’t load courses. ${userMessage(problem)}`}
      >
        {(courses) => <p>{courses.join(", ")}</p>}
      </QueryBoundary>,
    );

  it("shows the loading state while pending", () => {
    renderQuery({ status: "pending", refetch });
    expect(screen.getByText("Loading courses…")).toBeInTheDocument();
  });

  it("shows a failure as an error with Retry, never as empty", async () => {
    renderQuery({ status: "error", error: new ApiError({ kind: "timeout" }), refetch });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load courses. Request timed out. Please try again.");
    expect(screen.queryByText("No courses found.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps the data on screen when only a refresh failed", () => {
    renderQuery({ status: "error", error: new ApiError({ kind: "network" }), data: ["CS 341"], refetch });
    expect(screen.getByText("CS 341")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("tells empty from data", () => {
    const { unmount } = renderQuery({ status: "success", data: [], refetch });
    expect(screen.getByText("No courses found.")).toBeInTheDocument();
    unmount();
    renderQuery({ status: "success", data: ["CS 341", "CS 479"], refetch });
    expect(screen.getByText("CS 341, CS 479")).toBeInTheDocument();
  });

  it("prints the page’s own sentence, or the page’s own drawing, in place of the error row", () => {
    const { unmount } = render(
      <QueryBoundary query={{ status: "error", error: new Error("boom"), refetch }} loading={null} errorMessage="Couldn’t load sections. Your plan still works.">
        {() => null}
      </QueryBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load sections. Your plan still works.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("boom");
    unmount();
    render(
      <QueryBoundary query={{ status: "error", error: new Error("boom"), refetch }} loading={null} error={({ retry }) => <button onClick={retry}>Try again</button>}>
        {() => null}
      </QueryBoundary>,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("has a state of its own for an address that names nothing", () => {
    renderQuery({ status: "error", error: new ApiError({ kind: "not_found", status: 404 }), refetch }, { notFound: "Professor not found." });
    expect(screen.getByText("Professor not found.")).toBeInTheDocument();
  });
});

describe("OfflineBanner (G-26)", () => {
  /** Renders the banner online at 15:22, then drops the connection; returns a way to bring it back. */
  function goOffline(banner: ReactElement) {
    vi.useFakeTimers({ now: new Date(2026, 10, 19, 15, 22) });
    render(banner);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event("offline")));
    return () => {
      act(() => void window.dispatchEvent(new Event("online")));
    };
  }

  afterEach(() => {
    act(() => onlineManager.setOnline(true));
    vi.useRealTimers();
  });

  it("appears when the connection goes, with the time the page’s data is from, and leaves when it is back", () => {
    const backOnline = goOffline(<OfflineBanner showing="courses" dataUpdatedAt={new Date(2026, 10, 19, 15, 10).getTime()} />);
    // The data's own time, not the later moment the connection went (spec a.4: print is honest).
    expect(screen.getByRole("status")).toHaveTextContent(
      "You’re offline. Showing courses as they were at 15:10. Search, seat counts and chat pause until you’re back.",
    );
    // The time is set as data, in mono (spec d.1).
    expect(screen.getByText("15:10")).toHaveClass("font-mono");
    backOnline();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("comes back, with the new time, when the connection goes a second time", () => {
    const backOnline = goOffline(<OfflineBanner showing="courses" />);
    backOnline();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    vi.setSystemTime(new Date(2026, 10, 19, 15, 31));
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(screen.getByRole("status")).toHaveTextContent("You went offline at 15:31.");
  });

  it("says only when the connection went when the page cannot say how old its data is", () => {
    goOffline(<OfflineBanner showing="courses" dataUpdatedAt={0} />);
    expect(screen.getByRole("status")).toHaveTextContent("You went offline at 15:22. Search, seat counts and chat pause until you’re back.");
    expect(screen.getByRole("status")).not.toHaveTextContent("as they were");
  });
});

describe("OfflineStrip", () => {
  it("names the page itself when it is not told what the page shows", () => {
    const morning = new Date();
    morning.setHours(9, 5, 0, 0);
    render(<OfflineStrip dataFrom={morning} offlineSince={null} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "You’re offline. Showing this page as it was at 09:05. Search, seat counts and chat pause until you’re back.",
    );
  });

  it("puts the day in front of a time that is not today’s", () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 19, 0, 10) });
    try {
      render(<OfflineStrip dataFrom={new Date(2026, 10, 18, 23, 50)} offlineSince={new Date(2026, 10, 19, 0, 5)} showing="courses" />);
      expect(screen.getByRole("status")).toHaveTextContent("Showing courses as they were on 18 Nov at 23:50.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves out the time when it knows neither", () => {
    render(<OfflineStrip dataFrom={null} offlineSince={null} showing="courses" />);
    expect(screen.getByRole("status")).toHaveTextContent("You’re offline. Search, seat counts and chat pause until you’re back.");
  });
});

describe("ConfirmDialog (map D7, BUG-16)", () => {
  function setup(onConfirm: () => Promise<void>) {
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog open onOpenChange={onOpenChange} title="Delete Plan A?" confirmLabel="Delete Plan A" pendingLabel="Deleting Plan A…" cancelLabel="Keep Plan A" onConfirm={onConfirm}>
        <p>This can’t be undone.</p>
      </ConfirmDialog>,
    );
    return { onOpenChange };
  }

  it("asks with the thing named and starts on the way out", () => {
    setup(() => Promise.resolve());
    expect(screen.getByRole("alertdialog", { name: "Delete Plan A?" })).toHaveAccessibleDescription("This can’t be undone.");
    expect(screen.getByRole("button", { name: "Keep Plan A" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Delete Plan A" })).toHaveClass("text-destructive");
  });

  it("stays open and busy while the action runs, then closes", async () => {
    let finish: () => void = () => undefined;
    const { onOpenChange } = setup(() => new Promise<void>((resolve) => (finish = resolve)));
    await userEvent.click(screen.getByRole("button", { name: "Delete Plan A" }));
    const action = screen.getByRole("button", { name: "Deleting Plan A…" });
    expect(action).toBeDisabled();
    expect(action.querySelector(".stepper")).not.toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(() => {
      finish();
      return Promise.resolve();
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("stays open when the action fails, so the person can try again or back out", async () => {
    const { onOpenChange } = setup(() => Promise.reject(new Error("server error")));
    await userEvent.click(screen.getByRole("button", { name: "Delete Plan A" }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: "Delete Plan A" })).toBeEnabled();
    // Once the action has settled, Escape is a way out again.
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("cannot be dismissed while the action runs, so its outcome is never hidden, and closes once it succeeds", async () => {
    let finish: () => void = () => undefined;
    const onOpenChange = vi.fn();
    function ControlledDialog() {
      const [open, setOpen] = useState(true);
      const change = (next: boolean) => {
        onOpenChange(next);
        setOpen(next);
      };
      return (
        <ConfirmDialog
          open={open}
          onOpenChange={change}
          title="Delete Plan A?"
          confirmLabel="Delete Plan A"
          pendingLabel="Deleting Plan A…"
          onConfirm={() => new Promise<void>((resolve) => (finish = resolve))}
        >
          <p>This can’t be undone.</p>
        </ConfirmDialog>
      );
    }
    render(<ControlledDialog />);
    const user = userEvent.setup();
    const dialog = screen.getByRole("alertdialog", { name: "Delete Plan A?" });
    // The scrim is the overlay drawn just before the frame that holds the dialog.
    const scrim = dialog.parentElement?.previousElementSibling;
    if (!(scrim instanceof HTMLElement)) throw new Error("Expected the scrim before the dialog’s frame.");

    await user.click(screen.getByRole("button", { name: "Delete Plan A" }));
    await user.keyboard("{Escape}");
    await user.click(scrim);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Delete Plan A?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deleting Plan A…" })).toBeDisabled();

    await act(() => {
      finish();
      return Promise.resolve();
    });
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
