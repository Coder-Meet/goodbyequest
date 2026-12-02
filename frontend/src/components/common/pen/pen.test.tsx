import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PenNote, PenProposalMark, PenStrike, PenTick } from "./Pen";
import { canHandwrite, handwriting, strikePath } from "./strokes";

describe("strikePath", () => {
  it("is one closed outline, the same for the same seed and different for another", () => {
    const path = strikePath(3);
    expect(path.startsWith("M")).toBe(true);
    expect(path.endsWith("Z")).toBe(true);
    expect(strikePath(3)).toBe(path);
    expect(strikePath(4)).not.toBe(path);
    // 73 points along the stroke and 18 for the lift, each on both edges.
    expect(path.split("L")).toHaveLength((73 + 18) * 2);
  });
});

describe("handwriting", () => {
  it("draws the aside and the P-numbers, each instance a little different", () => {
    const note = handwriting("you still enrol there, sorry");
    expect(note.d.length).toBeGreaterThan(100);
    expect(note.width).toBeGreaterThan(note.height);
    expect(handwriting("P1", 12).d).not.toBe(handwriting("P1", 13).d);
    expect(handwriting("P1", 12)).toEqual(handwriting("P1", 12));
  });

  it("refuses a letter it has no stroke for, instead of faking one", () => {
    expect(canHandwrite("P9")).toBe(true);
    expect(canHandwrite("Goodbye")).toBe(false);
    expect(() => handwriting("Q")).toThrow('The pen has no stroke for "Q".');
  });
});

describe("pen marks", () => {
  it("are decoration, except a note, whose words are its name", () => {
    const { container } = render(
      <>
        <PenStrike />
        <PenTick />
        <PenNote text="you still enrol there, sorry" />
      </>,
    );
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
    expect(screen.getByRole("img", { name: "you still enrol there, sorry" })).toHaveClass("text-pen");
  });

  it("name a proposal’s mark once, as its P-number", () => {
    render(<PenProposalMark number={1} />);
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img", { name: "P1" })).toBeInTheDocument();
  });

  it("draw the tick at 3px, and draw once, waiting until in view when asked", () => {
    const { container } = render(
      <>
        <PenTick draw="mount" />
        <PenStrike draw="view" />
      </>,
    );
    const [tick, strike] = container.querySelectorAll("svg");
    expect(tick).toHaveClass("[--pen-w:3px]");
    expect(tick).toHaveAttribute("data-pen-draw", "drawing");
    // jsdom has no IntersectionObserver, so everything counts as in view at once.
    act(() => undefined);
    expect(strike).toHaveAttribute("data-pen-draw", "drawing");
  });
});
