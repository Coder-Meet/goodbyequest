import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEMO_BANNER_ID, DemoBanner, mountDemoBanner } from "./DemoBanner";

describe("DemoBanner", () => {
  it('says "Demo data" in its own landmark, naming any scenario but the default', () => {
    const { rerender } = render(<DemoBanner scenario="default" />);
    expect(screen.getByRole("complementary", { name: "Demo mode" })).toHaveTextContent(/^Demo data$/);
    rerender(<DemoBanner scenario="sparse" />);
    expect(screen.getByRole("complementary", { name: "Demo mode" })).toHaveTextContent("Demo data · sparse");
  });

  it("never takes a click, so it cannot cover a control", () => {
    render(<DemoBanner scenario="default" />);
    expect(screen.getByRole("complementary")).toHaveClass("pointer-events-none");
  });

  it("sits bottom right, clear of the rail's Sign out at the bottom left, and above the tab bar on phones", () => {
    render(<DemoBanner scenario="default" />);
    expect(screen.getByRole("complementary")).toHaveClass("bottom-2", "right-2", "max-tablet:bottom-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom)+8px)]");
    expect(screen.getByRole("complementary")).not.toHaveClass("left-2");
  });
});

describe("mountDemoBanner", () => {
  it("renders once, outside the app's root, however often it is called", async ({ onTestFinished }) => {
    onTestFinished(mountDemoBanner("errors"));
    onTestFinished(mountDemoBanner("errors"));
    expect(document.querySelectorAll(`#${DEMO_BANNER_ID}`)).toHaveLength(1);
    const host = document.getElementById(DEMO_BANNER_ID);
    expect(host?.parentElement).toBe(document.body);
    await waitFor(() => expect(within(host ?? document.body).getByText("Demo data · errors")).toBeInTheDocument());
  });

  it("can be removed again by the call that mounted it", async () => {
    const unmount = mountDemoBanner("default");
    await screen.findByRole("complementary", { name: "Demo mode" });
    unmount();
    expect(document.getElementById(DEMO_BANNER_ID)).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Demo mode" })).not.toBeInTheDocument();
  });
});
