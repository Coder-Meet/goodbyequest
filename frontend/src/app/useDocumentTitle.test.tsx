import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useDocumentTitle, useDocumentTitleOverride } from "./useDocumentTitle";

describe("useDocumentTitle (G-04)", () => {
  it("shows the most recent title, keeps it when an earlier caller leaves, and gives the route’s back when its own caller does", () => {
    const override = renderHook(() => useDocumentTitleOverride());
    const leaving = renderHook(() => useDocumentTitle("CS 135"));
    expect(override.result.current).toBe("CS 135");

    // The next page names the tab before the previous one has gone.
    const named: { title: string | null } = { title: "Brad Lushman" };
    const next = renderHook(({ title }: { title: string | null }) => useDocumentTitle(title), { initialProps: named });
    expect(override.result.current).toBe("Brad Lushman");
    leaving.unmount();
    expect(override.result.current).toBe("Brad Lushman");

    next.rerender({ title: "Brad Lushman, CS" });
    expect(override.result.current).toBe("Brad Lushman, CS");
    next.rerender({ title: null });
    expect(override.result.current).toBeNull();
  });

  it("gives the route’s title back when the page unmounts", () => {
    const override = renderHook(() => useDocumentTitleOverride());
    const page = renderHook(() => useDocumentTitle("CS 135"));
    page.unmount();
    expect(override.result.current).toBeNull();
  });
});
