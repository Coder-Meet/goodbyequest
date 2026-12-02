import { durationMs, easing } from "@/lib/motion";

/**
 * The design tokens (DESIGN-SPEC b), the one place their values live. tokens.css is generated from
 * this file (tokens.test.ts fails when the two differ; `npx vitest run src/styles --update` rewrites
 * it), and the contrast report reads the same values.
 *
 * Colours are HSL triplets, so Tailwind can add an alpha (`bg-primary/50`). The hex each one
 * round-trips to is in its note.
 */

export interface ColourToken {
  name: string;
  light: string;
  dark: string;
  note?: string;
}

export interface TokenGroup {
  title: string;
  tokens: readonly ColourToken[];
}

const same = (name: string, value: string, note?: string): ColourToken => ({ name, light: value, dark: value, note });

const COURSE = [
  { name: "Sky", light: ["203.3 92.5% 68.8%", "#66C0F9"], dark: "202.9 76.2% 62.2%", deep: ["202.9 63.6% 19.4%", "#123951"] },
  { name: "Iris", light: ["256.2 100% 75.3%", "#A381FF"], dark: "256.8 78.6% 68.8%", deep: ["255.5 44.9% 13.5%", "#1B1332"] },
  { name: "Rose", light: ["331.7 83.2% 79%", "#F69DC7"], dark: "331.4 62.9% 72.5%", deep: ["324.8 73.1% 23.3%", "#671043"] },
  { name: "Lemon", light: ["57 97.4% 44.9%", "#E2D703"], dark: "56.6 89.1% 43.3%", deep: ["57.2 39.4% 21.4%", "#4C4A21"] },
  { name: "Aqua", light: ["178.6 89.5% 62.5%", "#4AF5F1"], dark: "178.7 77% 53.9%", deep: ["179 51.3% 22.5%", "#1C5756"] },
  { name: "Plum", light: ["286.6 35.1% 62.5%", "#B27EC1"], dark: "286.4 29.7% 56.5%", deep: ["287 86% 8.4%", "#200328"] },
  { name: "Stone", light: ["23.1 6.9% 62.9%", "#A79F9A"], dark: "23.1 5.9% 57.1%", deep: ["21.8 15.5% 13.9%", "#29221E"] },
  { name: "Steel", light: ["204.4 12.3% 57.1%", "#84949F"], dark: "204.4 10.8% 51.2%", deep: ["204.5 64.7% 6.7%", "#06131C"] },
] as const;

export const COURSE_COLOUR_NAMES = COURSE.map((course) => course.name);

export const COLOUR_GROUPS: readonly TokenGroup[] = [
  {
    title: "Paper and ink",
    tokens: [
      { name: "background", light: "42.9 28% 95.1%", dark: "60 3.7% 5.3%", note: "#F6F4EF / #0E0E0D page, rail, heads" },
      { name: "foreground", light: "60 5.3% 7.5%", dark: "45 23.5% 93.3%", note: "#141412 / #F2F0EA ink" },
      { name: "card", light: "0 0% 100%", dark: "60 2.1% 9.2%", note: "#FFFFFF / #181817 tables, inputs, lists" },
      { name: "card-foreground", light: "60 5.3% 7.5%", dark: "45 23.5% 93.3%" },
      { name: "popover", light: "0 0% 100%", dark: "60 3% 12.9%", note: "#FFFFFF / #222220 menus, dialogs, sheets" },
      { name: "popover-foreground", light: "60 5.3% 7.5%", dark: "45 23.5% 93.3%" },
      { name: "secondary", light: "0 0% 100%", dark: "60 2.1% 9.2%" },
      { name: "secondary-foreground", light: "60 5.3% 7.5%", dark: "45 23.5% 93.3%" },
      { name: "muted", light: "43.6 22.4% 90.4%", dark: "60 3% 12.9%", note: "#ECE9E1 / #222220 hover ground, skeleton bars" },
      { name: "muted-foreground", light: "43.6 6.9% 31.2%", dark: "42.9 8.4% 67.5%", note: "#55524A / #B3AFA5 secondary text" },
      { name: "accent", light: "43.6 22.4% 90.4%", dark: "60 3% 12.9%", note: "shadcn’s neutral hover ground. Never cobalt" },
      { name: "accent-foreground", light: "60 5.3% 7.5%", dark: "45 23.5% 93.3%" },
      { name: "subtle", light: "41.5 6.5% 39.4%", dark: "41.5 5.3% 52.4%", note: '#6B675E / #8C887F labels, column heads, "Not posted"' },
      { name: "border", light: "44 16.5% 82.2%", dark: "45 4.1% 19.2%", note: "#D9D5CA / #33322F hairlines" },
      { name: "rule-faint", light: "41.5 21.3% 88%", dark: "60 2.7% 14.5%", note: "#E7E3DA / #262624 half hours, sub-rows" },
      { name: "input", light: "42.9 5.8% 52.9%", dark: "40 5.8% 40.8%", note: "#8E8A80 / #6E6A62 anything you type in or toggle" },
      { name: "input-hover", light: "38.2 4.3% 50%", dark: "41.5 5.8% 44.1%", note: "#85817A / #77736A a hovered secondary button" },
      { name: "calendar", light: "0 0% 100%", dark: "60 2.9% 6.9%", note: "#FFFFFF / #121211 calendar ground" },
      { name: "ink", light: "60 5.3% 7.5%", dark: "45 23.5% 93.3%" },
      { name: "on-ink", light: "42.9 28% 95.1%", dark: "60 3.7% 5.3%" },
    ],
  },
  {
    title: "Cobalt: the student’s hand",
    tokens: [
      { name: "primary", light: "227.5 74.7% 48%", dark: "227.7 80.1% 54.7%", note: "#1F45D6 / #2F55E8 the one filled action" },
      same("primary-foreground", "0 0% 100%"),
      { name: "primary-hover", light: "227.8 76% 39.2%", dark: "227.3 69% 45.5%", note: "#1837B0 / #2446C4" },
      { name: "primary-press", light: "228 75.8% 32.4%", dark: "227.1 69.9% 36.5%", note: "#142D91 / #1C389E" },
      { name: "primary-tint", light: "227 74.2% 93.9%", dark: "229.3 46.4% 19%", note: "#E4E9FB / #1A2247 selected row" },
      { name: "ring", light: "227.5 74.7% 48%", dark: "226.6 100% 78%", note: "#1F45D6 / #8FA8FF focus ring" },
      { name: "link", light: "227.5 74.7% 48%", dark: "226.6 100% 78%" },
      { name: "pen", light: "227.5 74.7% 48%", dark: "226.6 100% 78%", note: "every pen mark" },
    ],
  },
  {
    title: "Status: always with a word and a shape",
    tokens: [
      { name: "success", light: "146.6 63.2% 24.5%", dark: "139.8 50.8% 62.5%", note: "#17663A / #6FD08F open, add" },
      { name: "success-tint", light: "138.8 40% 92.2%", dark: "145.7 38.2% 10.8%", note: "#E3F3E8 / #11261A" },
      { name: "success-mark", light: "145.7 65.1% 33.7%", dark: "142.4 48.4% 47.8%", note: "#1E8E4E / #3FB56B" },
      { name: "warning", light: "32.6 100% 27.1%", dark: "39.2 86.5% 62.2%", note: "#8A4B00 / #F2B84B nearly full, caution" },
      { name: "warning-tint", light: "39.5 86.4% 91.4%", dark: "39.4 68.6% 10%", note: "#FCEFD6 / #2B1F08" },
      { name: "warning-mark", light: "35.9 100% 36.1%", dark: "38.2 73.9% 53.3%", note: "#B86E00 / #E0A030" },
      { name: "destructive", light: "3.5 71.6% 37.3%", dark: "5.6 100% 74.7%", note: "#A3231B / #FF8A7E full, remove, error" },
      { name: "destructive-foreground", light: "0 0% 100%", dark: "60 2.1% 9.2%" },
      { name: "destructive-tint", light: "7.5 75% 93.7%", dark: "4.3 43.8% 12.5%", note: "#FBE6E3 / #2E1412" },
      { name: "destructive-mark", light: "4 65.7% 50.8%", dark: "4 83.3% 64.7%", note: "#D43A2F / #F0645A" },
      { name: "info", light: "43.6 6.9% 31.2%", dark: "42.9 8.4% 67.5%", note: "neutral notices are ink, never cobalt" },
      { name: "info-tint", light: "43.6 22.4% 90.4%", dark: "60 3% 12.9%" },
      { name: "conflict", light: "4.3 73.8% 40.4%", dark: "4.8 100% 68.4%", note: "#B3261B / #FF6B5E ring, hatch, numbered tag" },
      { name: "on-conflict", light: "0 0% 100%", dark: "60 3.7% 5.3%" },
    ],
  },
  {
    title: "Eight course colours: a field, the deep printed on it, and the outline of an unfilled block",
    tokens: COURSE.flatMap((course, index): ColourToken[] => {
      const slot = index + 1;
      return [
        { name: `c${slot}`, light: course.light[0], dark: course.dark, note: `${course.name} ${course.light[1]}; dims at night` },
        same(`c${slot}-deep`, course.deep[0], course.deep[1]),
        { name: `c${slot}-line`, light: `var(--c${slot}-deep)`, dark: `var(--c${slot})` },
      ];
    }),
  },
  {
    title: "Translucent and floating",
    tokens: [
      { name: "tag-plate", light: "rgb(20 20 18 / 0.08)", dark: "rgb(242 240 234 / 0.1)" },
      { name: "scrim", light: "rgb(20 20 18 / 0.42)", dark: "rgb(0 0 0 / 0.6)" },
      { name: "shadow-float", light: "0 10px 28px -10px rgb(20 20 18 / 0.28)", dark: "0 10px 28px -10px rgb(0 0 0 / 0.7)" },
    ],
  },
];

export type Theme = "light" | "dark";

/** Every colour token of one theme, by name (without the leading dashes). */
export function themeTokens(theme: Theme): ReadonlyMap<string, string> {
  return new Map(COLOUR_GROUPS.flatMap((group) => group.tokens.map((token) => [token.name, token[theme]] as const)));
}

/** Tokens that do not change with the theme. */
const BASE_TOKENS: readonly (readonly [string, string, string?])[] = [
  ["font-display", '"Bricolage Grotesque", "GQ Display Fallback", "Arial Narrow", sans-serif'],
  ["font-text", '"Instrument Sans", "GQ Text Fallback", "Helvetica Neue", Arial, sans-serif'],
  ["font-mono", '"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace'],
  ["display-axes", '"opsz" 96, "wdth" 90'],
  ["radius", "0.125rem", "2px: buttons, inputs, toasts. Rows, tables, dialogs and blocks are square"],
  ["corner-tut", "14px"],
  ["corner-lab", "14px"],
  ["corner-sem", "14px"],
  ["margin", "24px"],
  ["gutter", "24px"],
  ["control", "40px"],
  ["control-dense", "32px"],
  ["control-large", "52px"],
  ...Object.entries(easing).map(([name, points]) => [`ease-${name}`, `cubic-bezier(${points.join(", ")})`] as const),
  ...Object.entries(durationMs).map(([name, ms]) => [`duration-${name}`, `${ms}ms`] as const),
];

const declaration = (indent: string, name: string, value: string, note?: string) =>
  `${indent}--${name}: ${value};${note === undefined ? "" : ` /* ${note} */`}`;

function colourBlock(selector: string, theme: Theme, indent: string): string[] {
  const inner = `${indent}  `;
  return [
    `${indent}${selector} {`,
    `${inner}color-scheme: ${theme};`,
    ...COLOUR_GROUPS.flatMap((group) => [
      `${inner}/* ${group.title} */`,
      ...group.tokens.map((token) => declaration(inner, token.name, token[theme], token.note)),
    ]),
    `${indent}}`,
  ];
}

function overrides(media: string, values: readonly (readonly [string, string])[]): string[] {
  return [`  @media ${media} {`, "    :root {", ...values.map(([name, value]) => declaration("      ", name, value)), "    }", "  }"];
}

/** tokens.css, as written to disk. */
export function renderTokensCss(): string {
  return [
    "/*",
    " * GENERATED from src/styles/tokens.ts by tokens.test.ts. Edit tokens.ts, then run",
    " * `npx vitest run src/styles --update`.",
    " *",
    " * Themes: light is the default. `.dark` on <html> (or on any element, for a dark specimen inside a",
    " * light page) switches to dark, and `.light` holds light against a dark system. With neither class",
    " * the media query follows the system, so the right theme shows before any script has run.",
    " */",
    "@layer base {",
    ...colourBlock(":root,\n  .light", "light", "  "),
    "",
    ...colourBlock(".dark", "dark", "  "),
    "",
    "  @media (prefers-color-scheme: dark) {",
    ...colourBlock(":root:not(.light)", "dark", "    "),
    "  }",
    "",
    "  :root {",
    ...BASE_TOKENS.map(([name, value, note]) => declaration("    ", name, value, note)),
    "  }",
    "",
    ...overrides("(min-width: 1440px)", [["margin", "32px"]]),
    "",
    "  /* Every phone control is a 44px target. */",
    ...overrides("(max-width: 767px)", [
      ["margin", "16px"],
      ["gutter", "16px"],
      ["control", "44px"],
      ["control-dense", "44px"],
    ]),
    "",
    "  /* Reduced motion: every duration goes to zero, so nothing has to run for content to show. */",
    ...overrides(
      "(prefers-reduced-motion: reduce)",
      Object.keys(durationMs).map((name) => [`duration-${name}`, "0ms"] as const),
    ),
    "}",
    "",
  ].join("\n");
}
