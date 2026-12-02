import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CodeText, splitCodes } from "./codeText";

describe("splitCodes", () => {
  it("finds course codes, with or without a section, and leaves the rest as text", () => {
    expect(splitCodes("Remove CS 479 LEC 003 or MATH 135 TUT 101 from ECE 457C.")).toEqual([
      { text: "Remove ", isCode: false },
      { text: "CS 479 LEC 003", isCode: true },
      { text: " or ", isCode: false },
      { text: "MATH 135 TUT 101", isCode: true },
      { text: " from ", isCode: false },
      { text: "ECE 457C", isCode: true },
      { text: ".", isCode: false },
    ]);
  });

  it("does not mistake ordinary words or numbers for codes", () => {
    expect(splitCodes("Plan A has 7 sections; 15 messages left. UW U")).toEqual([
      { text: "Plan A has 7 sections; 15 messages left. UW U", isCode: false },
    ]);
  });
  it("also sets the codes it is given, longest first, as written and nowhere else", () => {
    expect(splitCodes("Add class 4904 (Mon 13:00–14:20) on Quest by 13:00.", ["13:00", "4904", "13:00–14:20", ""])).toEqual([
      { text: "Add class ", isCode: false },
      { text: "4904", isCode: true },
      { text: " (Mon ", isCode: false },
      { text: "13:00–14:20", isCode: true },
      { text: ") on Quest by ", isCode: false },
      { text: "13:00", isCode: true },
      { text: ".", isCode: false },
    ]);
  });

  it("reads a given code literally, not as a pattern", () => {
    expect(splitCodes("Section 1.5 or 105", ["1.5"])).toEqual([
      { text: "Section ", isCode: false },
      { text: "1.5", isCode: true },
      { text: " or 105", isCode: false },
    ]);
  });
});

describe("CodeText", () => {
  it("keeps the sentence whole and sets each code in mono", () => {
    const { container } = render(
      <p>
        <CodeText text="BET 210 LEC 081 is full." />
      </p>,
    );
    expect(container).toHaveTextContent("BET 210 LEC 081 is full.");
    expect(screen.getByText("BET 210 LEC 081")).toHaveClass("cx");
  });
});
