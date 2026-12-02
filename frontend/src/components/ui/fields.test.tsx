import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Input } from "./input";
import { Select, SelectTrigger, SelectValue } from "./select";
import { Textarea } from "./textarea";

// jsdom applies no stylesheet, so these check that the input's 40px height is replaced in the class
// list (two height classes would leave it to the stylesheet's order). The rendered heights are
// measured in e2e/gallery.spec.ts.

describe("Input", () => {
  it("lets a page set another height through className", () => {
    render(<Input aria-label="Search" className="h-control-large" />);
    const input = screen.getByRole("textbox", { name: "Search" });
    expect(input).toHaveClass("h-control-large");
    expect(input).not.toHaveClass("h-control");
  });
});

describe("Textarea", () => {
  it("takes its height from its rows, at least 80px, not the input’s fixed height", () => {
    render(<Textarea aria-label="Message" rows={6} />);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea).toHaveClass("h-auto", "min-h-20");
    expect(textarea).not.toHaveClass("h-control");
  });
});

describe("SelectTrigger", () => {
  function renderTrigger(variant?: "field" | "bare") {
    render(
      <Select defaultValue="plan-a">
        <SelectTrigger aria-label="Schedule to change" variant={variant}>
          <SelectValue placeholder="Plan A" />
        </SelectTrigger>
      </Select>,
    );
    return screen.getByRole("combobox", { name: "Schedule to change" });
  }

  it("is the input’s box by default", () => {
    expect(renderTrigger()).toHaveClass("h-control", "border-input");
  });

  it("drops the box when bare: 36px (44 on phones), no border, no ground", () => {
    const trigger = renderTrigger("bare");
    expect(trigger).toHaveClass("h-9", "max-tablet:h-11", "border-transparent", "bg-transparent");
    expect(trigger).not.toHaveClass("h-control");
    expect(trigger).not.toHaveClass("bg-card");
  });
});
