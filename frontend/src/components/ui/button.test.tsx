import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./button";

describe("Button", () => {
  it("is the cobalt Primary by default, and the stock names map to the spec’s variants", () => {
    render(
      <>
        <Button>Apply P1</Button>
        <Button variant="outline">Reload page</Button>
        <Button variant="secondary">Export (.ics)</Button>
        <Button variant="destructive">Remove</Button>
        <Button variant="link">Show all 9</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Apply P1" })).toHaveClass("bg-primary", "text-primary-foreground");
    expect(screen.getByRole("button", { name: "Reload page" })).toHaveClass("bg-card", "border-input");
    expect(screen.getByRole("button", { name: "Export (.ics)" })).toHaveClass("bg-card", "border-input");
    expect(screen.getByRole("button", { name: "Remove" })).toHaveClass("text-destructive", "border-destructive-mark");
    const quiet = screen.getByRole("button", { name: "Show all 9" });
    expect(quiet).toHaveClass("underline", "h-auto", "p-0");
    // The size's box is replaced, not left for the stylesheet's order to decide.
    expect(quiet).not.toHaveClass("h-control");
    expect(quiet).not.toHaveClass("px-4");
  });

  it("while pending is disabled, marked busy, and shows the stepper beside the label", async () => {
    const onClick = vi.fn();
    render(
      <Button pending onClick={onClick}>
        Applying P1…
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Applying P1…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector(".stepper")).not.toBeNull();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders its child element with the button’s look when asChild is set", () => {
    render(
      <Button asChild variant="secondary">
        <a href="/app/courses">Browse courses</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Browse courses" });
    expect(link).toHaveAttribute("href", "/app/courses");
    expect(link).toHaveClass("border-input");
  });

  it("is 40px tall, 32 dense and 52 large, through the control tokens that become 44px on phones", () => {
    render(
      <>
        <Button>Default</Button>
        <Button size="sm">Dense</Button>
        <Button size="lg">Large</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Default" })).toHaveClass("h-control");
    expect(screen.getByRole("button", { name: "Dense" })).toHaveClass("h-control-dense");
    expect(screen.getByRole("button", { name: "Large" })).toHaveClass("h-control-large");
  });
});
