import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";
import type {
  ANIMATION_NAMES,
  DURATION_NAMES,
  EASING_NAMES,
  FONT_SIZE_NAMES,
  FONT_WEIGHT_NAMES,
  RADIUS_NAMES,
  Scale,
  SHADOW_NAMES,
  SPACING_NAMES,
} from "./src/styles/themeNames";

// The GoodbyeQuest theme (DESIGN-SPEC b.5). Every colour is a token from src/styles/tokens.css, so
// both themes come from one set of class names. Tailwind's default palette is replaced, not
// extended: a colour that is not a token cannot be used by accident.

const hsl = (token: string) => `hsl(var(--${token}) / <alpha-value>)`;
const course = (slot: number) => ({ DEFAULT: hsl(`c${slot}`), deep: hsl(`c${slot}-deep`), line: hsl(`c${slot}-line`) });

/**
 * State variants that the component gallery can also switch on statically with `data-preview`, so a
 * specimen shows its hover or pressed look with the same classes the real state uses (focus comes
 * from base.css, which styles `[data-preview="focus"]` like `:focus-visible`). Hover only applies on
 * devices that can hover (spec h).
 */
const previewableStates = plugin((api) => {
  api.addVariant("ui-hover", ["@media (hover: hover) and (pointer: fine) { &:hover }", '&[data-preview="hover"]']);
  api.addVariant("ui-active", ["&:active", '&[data-preview="active"]']);
  api.addVariant("group-ui-hover", [
    "@media (hover: hover) and (pointer: fine) { :merge(.group):hover & }",
    ':merge(.group)[data-preview="hover"] &',
  ]);
});

// The theme's own scales. Each is typed against its list in themeNames.ts, which `cn` also reads, so
// a name added here without being listed there (or the reverse) fails the typecheck. A size the spec
// gives one weight (d.1) carries it; a `font-*` class after it still wins.

const fontSize = {
  "display-xl": ["clamp(4rem, 10.4vw, 10rem)", { lineHeight: "0.86", letterSpacing: "-0.012em", fontWeight: "400" }],
  "display-l": ["clamp(2.5rem, 5.6vw, 5rem)", { lineHeight: "0.95", letterSpacing: "-0.02em", fontWeight: "400" }],
  "title-1": ["2.5rem", { lineHeight: "2.625rem", letterSpacing: "-0.015em", fontWeight: "520" }],
  "page-title": ["1.75rem", { lineHeight: "1", letterSpacing: "-0.02em", fontWeight: "520" }],
  "title-2": ["1.5rem", { lineHeight: "1.8125rem", letterSpacing: "-0.025em", fontWeight: "500" }],
  "title-3": ["1.125rem", { lineHeight: "1.5rem", letterSpacing: "-0.015em", fontWeight: "600" }],
  lede: ["1.25rem", { lineHeight: "1.75rem", letterSpacing: "-0.01em" }],
  body: ["1rem", { lineHeight: "1.5rem", letterSpacing: "-0.005em" }],
  ui: ["0.875rem", { lineHeight: "1.25rem" }],
  dense: ["0.8125rem", { lineHeight: "1.125rem" }],
  data: ["0.8125rem", { lineHeight: "1.125rem" }],
  label: ["0.75rem", { lineHeight: "1rem", letterSpacing: "0.04em", fontWeight: "500" }],
  small: ["0.75rem", { lineHeight: "1rem" }],
} satisfies Scale<typeof FONT_SIZE_NAMES, [string, { lineHeight: string; letterSpacing?: string; fontWeight?: string }]>;

const fontWeight = {
  // Bricolage's title weight and the mono weight used for codes inside running text.
  title: "520",
  code: "450",
} satisfies Scale<typeof FONT_WEIGHT_NAMES>;

const radius = { tut: "14px" } satisfies Scale<typeof RADIUS_NAMES>;

const boxShadow = { float: "var(--shadow-float)" } satisfies Scale<typeof SHADOW_NAMES>;

const spacing = {
  rail: "240px",
  "rail-collapsed": "56px",
  "page-head": "56px",
  tabbar: "60px",
  touch: "44px",
  control: "var(--control)",
  "control-dense": "var(--control-dense)",
  "control-large": "var(--control-large)",
  "code-col": "96px",
  "seats-col": "88px",
  margin: "var(--margin)",
  gutter: "var(--gutter)",
} satisfies Scale<typeof SPACING_NAMES>;

const transitionTimingFunction = {
  settle: "var(--ease-settle)",
  travel: "var(--ease-travel)",
  leave: "var(--ease-leave)",
} satisfies Scale<typeof EASING_NAMES>;

const transitionDuration = {
  fast: "var(--duration-fast)",
  base: "var(--duration-base)",
  panel: "var(--duration-panel)",
  pen: "var(--duration-pen)",
  reveal: "var(--duration-reveal)",
  hero: "var(--duration-hero)",
} satisfies Scale<typeof DURATION_NAMES>;

const animation = {
  rise: "gq-rise var(--duration-base) var(--ease-settle)",
  sink: "gq-sink var(--duration-fast) var(--ease-leave) forwards",
  "dialog-in": "gq-dialog-in var(--duration-panel) var(--ease-settle)",
  "dialog-out": "gq-dialog-out var(--duration-fast) var(--ease-leave) forwards",
  "fade-in": "gq-fade-in var(--duration-panel) var(--ease-settle)",
  "fade-out": "gq-fade-out var(--duration-fast) var(--ease-leave) forwards",
  // Reduced motion: sheets and dialogs only fade (spec h).
  "fade-in-reduced": "gq-fade-in 120ms linear",
  "fade-out-reduced": "gq-fade-out 120ms linear forwards",
  "sheet-in-bottom": "gq-sheet-in-bottom var(--duration-panel) var(--ease-travel)",
  "sheet-out-bottom": "gq-sheet-out-bottom var(--duration-base) var(--ease-leave) forwards",
  "sheet-in-top": "gq-sheet-in-top var(--duration-panel) var(--ease-travel)",
  "sheet-out-top": "gq-sheet-out-top var(--duration-base) var(--ease-leave) forwards",
  "sheet-in-left": "gq-sheet-in-left var(--duration-panel) var(--ease-travel)",
  "sheet-out-left": "gq-sheet-out-left var(--duration-base) var(--ease-leave) forwards",
  "sheet-in-right": "gq-sheet-in-right var(--duration-panel) var(--ease-travel)",
  "sheet-out-right": "gq-sheet-out-right var(--duration-base) var(--ease-leave) forwards",
  "settle-in": "gq-settle-in var(--duration-base) var(--ease-settle)",
  // The input-otp caret, applied with `motion-safe:` so reduced motion keeps it steady.
  "caret-blink": "caret-blink 1.25s ease-out infinite",
} satisfies Scale<typeof ANIMATION_NAMES>;

/**
 * Test code, whose classes stay out of the app's stylesheet. The kits' test pages are test code too,
 * so their Vite configs put these back for their own builds.
 */
export const TEST_CODE = ["!./src/**/*.test.{ts,tsx}", "!./src/**/testing/**", "!./src/**/testing.{ts,tsx}"];

/**
 * The component gallery, which only development and demo builds route to (src/app/router.tsx).
 * Production builds leave its classes out of the app's stylesheet (vite.config.ts).
 */
export const GALLERY_CODE = "!./src/components/gallery/**";

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}", ...TEST_CODE],
  // Words the code holds as plain words (an icon's name, a sentence, a comment) that would otherwise
  // print utilities no element uses; `filter` alone also brings its variable resets onto every element.
  blocklist: ["container", "collapse", "filter", "transform"],
  future: { hoverOnlyWhenSupported: true },
  theme: {
    colors: {
      transparent: "transparent",
      current: "currentColor",
      inherit: "inherit",
      border: hsl("border"),
      input: { DEFAULT: hsl("input"), hover: hsl("input-hover") },
      ring: hsl("ring"),
      background: hsl("background"),
      foreground: hsl("foreground"),
      primary: {
        DEFAULT: hsl("primary"),
        foreground: hsl("primary-foreground"),
        hover: hsl("primary-hover"),
        press: hsl("primary-press"),
        tint: hsl("primary-tint"),
      },
      secondary: { DEFAULT: hsl("secondary"), foreground: hsl("secondary-foreground") },
      destructive: {
        DEFAULT: hsl("destructive"),
        foreground: hsl("destructive-foreground"),
        tint: hsl("destructive-tint"),
        mark: hsl("destructive-mark"),
      },
      muted: { DEFAULT: hsl("muted"), foreground: hsl("muted-foreground") },
      accent: { DEFAULT: hsl("accent"), foreground: hsl("accent-foreground") },
      popover: { DEFAULT: hsl("popover"), foreground: hsl("popover-foreground") },
      card: { DEFAULT: hsl("card"), foreground: hsl("card-foreground") },
      success: { DEFAULT: hsl("success"), tint: hsl("success-tint"), mark: hsl("success-mark") },
      warning: { DEFAULT: hsl("warning"), tint: hsl("warning-tint"), mark: hsl("warning-mark") },
      info: { DEFAULT: hsl("info"), tint: hsl("info-tint") },
      conflict: { DEFAULT: hsl("conflict"), foreground: hsl("on-conflict") },
      subtle: hsl("subtle"),
      "rule-faint": hsl("rule-faint"),
      calendar: hsl("calendar"),
      ink: { DEFAULT: hsl("ink"), foreground: hsl("on-ink") },
      link: hsl("link"),
      pen: hsl("pen"),
      c1: course(1),
      c2: course(2),
      c3: course(3),
      c4: course(4),
      c5: course(5),
      c6: course(6),
      c7: course(7),
      c8: course(8),
    },
    // Ascending, so a wider breakpoint always wins. Phones are `max-tablet:` (under 768px).
    screens: {
      sm: "640px",
      tablet: "768px",
      md: "900px",
      lg: "1024px",
      xl: "1200px",
      wide: "1280px",
      "2xl": "1440px",
    },
    extend: {
      fontFamily: {
        display: [
          '"Bricolage Grotesque", "GQ Display Fallback", "Arial Narrow", sans-serif',
          { fontVariationSettings: '"opsz" 96, "wdth" 90' },
        ],
        sans: ['"Instrument Sans"', '"GQ Text Fallback"', '"Helvetica Neue"', "Arial", "sans-serif"],
        mono: ['"Geist Mono"', "ui-monospace", '"SF Mono"', "Menlo", "Consolas", "monospace"],
      },
      fontSize,
      fontWeight,
      borderRadius: { none: "0", DEFAULT: "2px", sm: "2px", md: "2px", lg: "2px", ...radius },
      boxShadow,
      spacing,
      transitionTimingFunction,
      transitionDuration,
      keyframes: {
        "gq-rise": { from: { opacity: "0", transform: "translateY(4px)" } },
        "gq-sink": { to: { opacity: "0", transform: "translateY(4px)" } },
        "gq-dialog-in": { from: { opacity: "0", transform: "translateY(8px)" } },
        "gq-dialog-out": { to: { opacity: "0", transform: "translateY(8px)" } },
        "gq-fade-in": { from: { opacity: "0" } },
        "gq-fade-out": { to: { opacity: "0" } },
        "gq-sheet-in-bottom": { from: { transform: "translateY(100%)" } },
        "gq-sheet-out-bottom": { to: { transform: "translateY(100%)" } },
        "gq-sheet-in-top": { from: { transform: "translateY(-100%)" } },
        "gq-sheet-out-top": { to: { transform: "translateY(-100%)" } },
        "gq-sheet-in-left": { from: { transform: "translateX(-100%)" } },
        "gq-sheet-out-left": { to: { transform: "translateX(-100%)" } },
        "gq-sheet-in-right": { from: { transform: "translateX(100%)" } },
        "gq-sheet-out-right": { to: { transform: "translateX(100%)" } },
        "gq-settle-in": { from: { opacity: "0", transform: "scale(0.96)" } },
        // Used by the input-otp caret.
        "caret-blink": { "0%,70%,100%": { opacity: "1" }, "20%,50%": { opacity: "0" } },
      },
      animation,
    },
  },
  plugins: [previewableStates],
} satisfies Config;
