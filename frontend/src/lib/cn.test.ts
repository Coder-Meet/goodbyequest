import { describe, expect, it } from "vitest";
import { SPACING_NAMES } from "@/styles/themeNames";
import { cn } from "./cn";

describe("cn", () => {
  it("joins classes and drops falsy ones", () => {
    expect(cn("a", false, null, undefined, "b")).toBe("a b");
  });

  it("lets a later class win over an earlier one for the same property", () => {
    expect(cn("px-2 py-1", "px-4")).toBe("py-1 px-4");
    expect(cn("bg-card", "bg-muted")).toBe("bg-muted");
  });

  it("keeps the theme’s font sizes apart from its text colours", () => {
    expect(cn("text-ui text-foreground")).toBe("text-ui text-foreground");
    expect(cn("text-ui", "text-dense")).toBe("text-dense");
    expect(cn("text-subtle", "text-destructive")).toBe("text-destructive");
  });

  it("keeps the theme’s font weights apart from its families", () => {
    expect(cn("font-display font-title")).toBe("font-display font-title");
    expect(cn("font-medium", "font-title")).toBe("font-title");
  });
});

describe("cn with the theme’s own scales", () => {
  it.each(SPACING_NAMES)("lets a later class replace the %s spacing token, and the token replace an earlier class", (name) => {
    expect(cn(`h-${name}`, "h-auto")).toBe("h-auto");
    expect(cn("h-auto", `h-${name}`)).toBe(`h-${name}`);
    expect(cn(`min-h-${name}`, "min-h-0")).toBe("min-h-0");
    expect(cn(`w-${name}`, "w-full")).toBe("w-full");
    expect(cn(`size-${name}`, "size-8")).toBe("size-8");
    expect(cn(`px-${name}`, "p-0")).toBe("p-0");
    expect(cn(`mt-${name}`, "mt-2")).toBe("mt-2");
    expect(cn(`gap-${name}`, "gap-4")).toBe("gap-4");
    expect(cn(`top-${name}`, "top-0")).toBe("top-0");
  });

  it("keeps a spacing token beside a different property", () => {
    expect(cn("h-control px-margin")).toBe("h-control px-margin");
    expect(cn("h-control-dense", "w-control")).toBe("h-control-dense w-control");
  });

  it("replaces the theme’s radius, shadow, easing, duration and animation names", () => {
    expect(cn("rounded-tut", "rounded-none")).toBe("rounded-none");
    expect(cn("shadow-float", "shadow-none")).toBe("shadow-none");
    expect(cn("ease-settle", "ease-leave")).toBe("ease-leave");
    expect(cn("duration-fast", "duration-panel")).toBe("duration-panel");
    expect(cn("animate-rise", "animate-none")).toBe("animate-none");
  });
});
