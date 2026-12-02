import { describe, expect, it } from "vitest";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { plainButton } from "./plainButton";

describe("plainButton (the first-chunk screens' buttons)", () => {
  // Nothing merges these class lists, so a class that another one overrides would decide the look
  // by stylesheet order (a secondary button that lost its border to `border-transparent`). `cn`
  // knows the theme's names and drops every class a later one replaces: it must drop none.
  it.each(Object.entries(plainButton))("sets nothing twice in the %s button", (_variant, classes) => {
    expect(cn(classes).split(" ").sort()).toEqual(classes.split(" ").sort());
  });

  it.each([
    ["primary", "default", ["bg-primary", "border-transparent"]],
    ["secondary", "secondary", ["border-input", "bg-card"]],
    ["destructive", "destructive", ["border-destructive-mark", "text-destructive"]],
  ] as const)("draws the %s button with the design-system button’s colours", (plain, variant, colours) => {
    const designSystem = buttonVariants({ variant }).split(" ");
    for (const colour of colours) {
      expect(plainButton[plain].split(" ")).toContain(colour);
      expect(designSystem).toContain(colour);
    }
  });
});
