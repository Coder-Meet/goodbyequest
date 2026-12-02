import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConflictTag, ProposalTag, SlotMeter } from "./Counts";
import { Meter } from "./Meter";
import { SeatCount } from "./SeatCount";
import { StatusBadge, type StatusTone } from "./StatusBadge";
import { sectionKindOf, Tag } from "./Tag";

describe("StatusBadge (G-22: never colour alone)", () => {
  it.each([
    ["open", "Open"],
    ["nearlyFull", "Nearly full"],
    ["full", "Full"],
    ["unknown", "Seats N/A"],
  ] as [StatusTone, string][])("%s says %s beside a mark of its own shape", (tone, word) => {
    const { container } = render(<StatusBadge tone={tone} />);
    expect(container).toHaveTextContent(word);
    expect(container.querySelector(`[data-tone="${tone}"]`)).toHaveAttribute("aria-hidden", "true");
  });

  it("gives each state a different mark, not only a different colour", () => {
    const marks = (["open", "nearlyFull", "full", "unknown"] as const).map((tone) => {
      const { container } = render(<StatusBadge tone={tone} />);
      return container.querySelector("[data-tone]")?.className ?? "";
    });
    expect(marks[0]).toContain("inset_0_0_0_1.5px");
    expect(marks[1]).toContain("linear-gradient(to_top");
    expect(marks[2]).toContain("bg-destructive-mark");
    expect(marks[3]).toContain("outline-dashed");
  });

  it("takes a word of its own for the same state", () => {
    render(<StatusBadge tone="nearlyFull">Nearly used up</StatusBadge>);
    expect(screen.getByText("Nearly used up")).toBeInTheDocument();
  });
});

describe("SeatCount", () => {
  it("prints the count over the capacity, says it in words to screen readers, and is live", () => {
    const { container } = render(<SeatCount enrolled={73} capacity={81} status="nearlyFull" />);
    expect(container.firstElementChild).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText("73 of 81 seats taken")).toHaveClass("sr-only");
    expect(container).toHaveTextContent("73/81");
  });

  it("reads Seats N/A for 0/0 instead of a meter", () => {
    const { container } = render(<SeatCount enrolled={0} capacity={0} status="unknown" />);
    expect(container).toHaveTextContent("Seats N/A");
    expect(container.querySelector("[aria-hidden] span")).toBeNull();
  });

  it("groups large numbers", () => {
    const { container } = render(<SeatCount enrolled={1250} capacity={1250} status="full" />);
    expect(container).toHaveTextContent("1,250/1,250");
  });
});

describe("Meter", () => {
  it("fills to the share, and a full one fills all the way with an ink end cap (127 of 125 too)", () => {
    const { container, rerender } = render(<Meter value={57 / 81} tone="open" />);
    const fill = () => container.querySelector<HTMLElement>("span > span");
    expect(fill()?.style.width).toBe(`${(57 / 81) * 100}%`);
    rerender(<Meter value={127 / 125} tone="full" />);
    expect(fill()?.style.width).toBe("100%");
    expect(fill()).toHaveClass("shadow-[inset_-2px_0_0_hsl(var(--foreground))]");
  });
});

describe("Tag", () => {
  it("prints the type and number as UW sends them, with the type’s corner", () => {
    render(
      <>
        <Tag label="LEC 001" />
        <Tag label="TUT 101" />
        <Tag label="TST 201" />
        <Tag label="PRJ 001" />
      </>,
    );
    expect(screen.getByText("LEC 001")).toHaveAttribute("data-kind", "LEC");
    expect(screen.getByText("TUT 101")).toHaveClass("rounded-tr-[9px]");
    expect(screen.getByText("TST 201")).toHaveClass("border-dashed");
    expect(screen.getByText("PRJ 001")).toHaveAttribute("data-kind", "OTHER");
  });

  it("reads a bare number from old data as Sec on a square plate", () => {
    render(<Tag label="101" />);
    expect(screen.getByText("Sec 101")).toHaveAttribute("data-kind", "LEC");
  });

  it("finds the kind from the label’s first letters", () => {
    expect(sectionKindOf("lab 021")).toBe("LAB");
    expect(sectionKindOf("SEM 001")).toBe("SEM");
    expect(sectionKindOf("CLN 001")).toBe("OTHER");
  });
});

describe("counters", () => {
  it("prints a proposal’s number as a dashed tag, solid once applied", () => {
    const { rerender } = render(<ProposalTag number={1} />);
    expect(screen.getByText("P1")).toHaveClass("border-dashed");
    rerender(<ProposalTag number={1} applied />);
    expect(screen.getByText("P1")).toHaveClass("border-solid");
  });

  it("pads a conflict’s number to two digits", () => {
    render(<ConflictTag number={1} />);
    expect(screen.getByText("01")).toHaveClass("bg-conflict");
  });

  it("draws used and free slots and says the count in words", () => {
    const { container } = render(<SlotMeter used={4} total={5} />);
    expect(screen.getByText("4 of 5 used")).toHaveClass("sr-only");
    expect(container.querySelectorAll(".bg-current")).toHaveLength(4);
  });
});
