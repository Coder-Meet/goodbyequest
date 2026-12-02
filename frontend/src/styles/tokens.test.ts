import { describe, expect, it } from "vitest";
import tailwindConfig from "../../tailwind.config.ts?raw";
import { type Rgb, tokenRgb } from "./contrast";
import { renderTokensCss, themeTokens } from "./tokens";

const light = themeTokens("light");
const dark = themeTokens("dark");

describe("tokens", () => {
  it("are written to tokens.css exactly as generated", async () => {
    await expect(renderTokensCss()).toMatchFileSnapshot("./tokens.css");
  });

  it("put the same dark block in the class rule and in the system media query, so the first paint follows the system", () => {
    const css = renderTokensCss();
    const block = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      return css.slice(start + selector.length, css.indexOf("}", start)).replace(/\s+/g, " ");
    };
    expect(block(":root:not(.light)")).toBe(block(".dark"));
    expect(css).toContain("@media (prefers-color-scheme: dark) {\n    :root:not(.light) {");
  });

  it("has every role the spec names (b.1), with the values the spec gives", () => {
    expect(light.get("background")).toBe("42.9 28% 95.1%");
    expect(light.get("primary")).toBe("227.5 74.7% 48%");
    expect(dark.get("ring")).toBe("226.6 100% 78%");
    for (const role of ["subtle", "rule-faint", "calendar", "ink", "on-ink", "pen", "link", "conflict", "on-conflict", "tag-plate", "scrim", "shadow-float"]) {
      expect(light.has(role), `--${role}`).toBe(true);
    }
  });

  it("never maps cobalt to shadcn’s accent, which is a neutral hover ground", () => {
    expect(light.get("accent")).toBe(light.get("muted"));
    expect(dark.get("accent")).toBe(dark.get("muted"));
    expect(light.get("accent")).not.toBe(light.get("primary"));
  });

  it("defines every token the Tailwind theme refers to", () => {
    const named = [...tailwindConfig.matchAll(/hsl\("([\w-]+)"\)/g)].map((match) => match[1] ?? "");
    const courses = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((slot) => [`c${slot}`, `c${slot}-deep`, `c${slot}-line`]);
    expect(named.length).toBeGreaterThan(30);
    for (const token of [...named, ...courses]) {
      expect(light.has(token), `--${token}`).toBe(true);
    }
  });

  it("sends every duration to zero under reduced motion (G-24)", () => {
    const css = renderTokensCss();
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const name of ["fast", "base", "panel", "pen", "reveal", "hero"]) {
      expect(css).toMatch(new RegExp(`--duration-${name}: \\d+ms;`));
      expect(reduced).toContain(`--duration-${name}: 0ms;`);
    }
  });
});

/** CIE L*a*b* (D65) of an sRGB colour, for a perceptual distance between two colours. */
function lab({ r, g, b }: Rgb): [number, number, number] {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const xyz = [
    (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047,
    0.2126 * R + 0.7152 * G + 0.0722 * B,
    (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883,
  ].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  const [x = 0, y = 0, z = 0] = xyz;
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const distance = (a: Rgb, b: Rgb) => {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
};

describe("course colours (BUG-55)", () => {
  const slots = [1, 2, 3, 4, 5, 6, 7, 8];

  it.each(["light", "dark"] as const)("keep all eight fields clearly apart in the %s theme", (theme) => {
    const tokens = themeTokens(theme);
    const fields = slots.map((slot) => tokenRgb(tokens, `c${slot}`));
    const closest = Math.min(...fields.flatMap((a, i) => fields.slice(i + 1).map((b) => distance(a, b))));
    expect(closest).toBeGreaterThan(12);
  });

  it.each(["light", "dark"] as const)("keep every field away from the action and status colours in the %s theme", (theme) => {
    const tokens = themeTokens(theme);
    const reserved = ["primary", "success-mark", "warning-mark", "destructive-mark", "conflict"].map((name) => tokenRgb(tokens, name));
    for (const slot of slots) {
      const field = tokenRgb(tokens, `c${slot}`);
      expect(Math.min(...reserved.map((colour) => distance(field, colour))), `c${slot}`).toBeGreaterThan(15);
    }
  });
});
