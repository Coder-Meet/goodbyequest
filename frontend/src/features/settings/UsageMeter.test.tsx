import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UsageMeter } from "./UsageMeter";

function fillOf(share: number): HTMLElement {
  const { container } = render(<UsageMeter share={share} tone="ink" size="budget" />);
  const fill = container.querySelector<HTMLElement>("[data-fill]");
  if (fill === null) throw new Error("The meter has no fill.");
  return fill;
}

describe("UsageMeter", () => {
  it("fills to the share, clamped to the meter", () => {
    expect(fillOf(0.25).style.width).toBe("25%");
    expect(fillOf(1.4).style.width).toBe("100%");
    expect(fillOf(-0.2).style.width).toBe("0%");
  });

  it("keeps a sliver of fill once anything is used, and none for nothing", () => {
    expect(fillOf(0.0004)).toHaveClass("min-w-0.5");
    expect(fillOf(0)).not.toHaveClass("min-w-0.5");
  });

  it("is hidden from assistive tech, since the figures beside it say the same", () => {
    const { container } = render(<UsageMeter share={0.5} tone="caution" size="count" />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});
