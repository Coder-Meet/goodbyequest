import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SilentBoundary } from "./SilentBoundary";

function Broken(): never {
  throw new Error("stored step is out of range");
}

describe("SilentBoundary", () => {
  it("draws its children while they work", () => {
    render(
      <SilentBoundary name="Product tour" fallback={<p>Fallback</p>}>
        <p>The tour</p>
      </SilentBoundary>,
    );
    expect(screen.getByText("The tour")).toBeVisible();
    expect(screen.queryByText("Fallback")).not.toBeInTheDocument();
  });

  it("draws nothing in place of a part that failed, and names it in a warning", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(
      <div data-testid="slot">
        <SilentBoundary name="Product tour">
          <Broken />
        </SilentBoundary>
      </div>,
    );
    expect(screen.getByTestId("slot")).toBeEmptyDOMElement();
    expect(warn).toHaveBeenCalledWith("Product tour failed and was switched off", expect.any(Error));
  });

  it("draws its fallback in place of a part that failed", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(
      <SilentBoundary name="Term menu" fallback={<p>Winter 2027</p>}>
        <Broken />
      </SilentBoundary>,
    );
    expect(screen.getByText("Winter 2027")).toBeVisible();
  });
});
