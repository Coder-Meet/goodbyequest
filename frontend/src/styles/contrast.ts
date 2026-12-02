import { COURSE_COLOUR_NAMES, type Theme, themeTokens } from "./tokens";

/**
 * The WCAG contrast check over the token values, for both themes (checklist G-25).
 * contrast.test.ts fails when any pair is under its minimum and writes CONTRAST.md from the same
 * rows; the component gallery shows them too.
 */

export type TokenSet = ReadonlyMap<string, string>;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** A token's value with `var(--x)` references followed. */
function resolve(tokens: TokenSet, name: string, seen: readonly string[] = []): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`--${name} is not defined`);
  const reference = /^var\(--([\w-]+)\)$/.exec(value);
  if (reference?.[1] === undefined) return value;
  if (seen.includes(name)) throw new Error(`--${name} refers to itself`);
  return resolve(tokens, reference[1], [...seen, name]);
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return { r: channel(0), g: channel(8), b: channel(4) };
}

interface Paint {
  rgb: Rgb;
  alpha: number;
}

/** "227.5 74.7% 48%" (an HSL triplet) or "rgb(20 20 18 / 0.08)". */
function parsePaint(value: string): Paint {
  const triplet = /^([\d.]+) ([\d.]+)% ([\d.]+)%$/.exec(value);
  if (triplet) {
    return { rgb: hslToRgb(Number(triplet[1]), Number(triplet[2]) / 100, Number(triplet[3]) / 100), alpha: 1 };
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value);
  if (rgb) {
    return { rgb: { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) }, alpha: Number(rgb[4] ?? 1) };
  }
  throw new Error(`Not a colour: ${value}`);
}

/** A colour laid over an opaque ground. */
function over(top: Paint, ground: Rgb): Rgb {
  const mix = (a: number, b: number) => Math.round(a * top.alpha + b * (1 - top.alpha));
  return { r: mix(top.rgb.r, ground.r), g: mix(top.rgb.g, ground.g), b: mix(top.rgb.b, ground.b) };
}

function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function luminance({ r, g, b }: Rgb): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/** Text needs 4.5:1. Marks, outlines, rings and the pen need 3:1 (WCAG 1.4.11). */
const MINIMUM = { text: 4.5, graphic: 3 } as const;
export type PairKind = keyof typeof MINIMUM;

interface PairSpec {
  label: string;
  fg: string;
  bg: string;
  kind: PairKind;
  /** A translucent ground (the tag plate) laid over this opaque one first. */
  under?: string;
}

const GROUNDS = ["background", "card", "muted"] as const;
const GROUND_NAMES: Record<string, string> = {
  background: "page",
  card: "card",
  muted: "hover ground",
  popover: "popover",
  calendar: "calendar",
  "primary-tint": "selected row",
};
const onGrounds = (label: string, fg: string, kind: PairKind, grounds: readonly string[] = GROUNDS): PairSpec[] =>
  grounds.map((bg) => ({ label: `${label} on ${GROUND_NAMES[bg] ?? bg}`, fg, bg, kind }));

const COURSE_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** Every pairing the components put on screen. */
const PAIRS: readonly PairSpec[] = [
  ...onGrounds("text", "foreground", "text", [...GROUNDS, "popover", "calendar", "primary-tint"]),
  ...onGrounds("secondary text", "muted-foreground", "text", [...GROUNDS, "popover", "primary-tint"]),
  ...onGrounds("labels and column heads (subtle)", "subtle", "text", [...GROUNDS, "popover"]),
  { label: "primary button label", fg: "primary-foreground", bg: "primary", kind: "text" },
  { label: "primary button label, hovered", fg: "primary-foreground", bg: "primary-hover", kind: "text" },
  { label: "primary button label, pressed", fg: "primary-foreground", bg: "primary-press", kind: "text" },
  ...onGrounds("link and hovered code", "link", "text", [...GROUNDS, "primary-tint"]),
  { label: "toast and inverted option: on-ink on ink", fg: "on-ink", bg: "ink", kind: "text" },
  { label: "neutral notice: info on its tint", fg: "info", bg: "info-tint", kind: "text" },
  ...onGrounds("Open word", "success", "text", [...GROUNDS, "success-tint"]),
  ...onGrounds("Nearly full word", "warning", "text", [...GROUNDS, "warning-tint"]),
  ...onGrounds("Full word and destructive label", "destructive", "text", [...GROUNDS, "destructive-tint"]),
  { label: "conflict tag number", fg: "on-conflict", bg: "conflict", kind: "text" },
  ...GROUNDS.map((under) => ({
    label: `section tag text on its plate over the ${GROUND_NAMES[under] ?? under}`,
    fg: "foreground",
    bg: "tag-plate",
    under,
    kind: "text" as const,
  })),
  ...COURSE_SLOTS.map((slot) => ({
    label: `c${slot} ${COURSE_COLOUR_NAMES[slot - 1] ?? ""}: deep text on its field`,
    fg: `c${slot}-deep`,
    bg: `c${slot}`,
    kind: "text" as const,
  })),
  ...onGrounds("control border", "input", "graphic", ["background", "card"]),
  { label: "control border, hovered, on the hover ground", fg: "input-hover", bg: "muted", kind: "graphic" },
  ...onGrounds("focus ring", "ring", "graphic", [...GROUNDS, "popover", "calendar"]),
  // The selected row's 2px edge is drawn in the ring colour: the darker cobalt fill would be 2.6:1 on
  // the dark theme's tint.
  { label: "focus ring and selected-row edge on the selected row", fg: "ring", bg: "primary-tint", kind: "graphic" },
  ...onGrounds("pen", "pen", "graphic", ["background", "card", "calendar"]),
  ...onGrounds("Open mark", "success-mark", "graphic"),
  ...onGrounds("Nearly full mark", "warning-mark", "graphic"),
  ...onGrounds("Full mark and destructive border", "destructive-mark", "graphic"),
  ...onGrounds("conflict ring and hatch", "conflict", "graphic", ["background", "card", "calendar"]),
  ...COURSE_SLOTS.map((slot) => ({
    label: `c${slot} ${COURSE_COLOUR_NAMES[slot - 1] ?? ""}: unfilled block outline on the calendar`,
    fg: `c${slot}-line`,
    bg: "calendar",
    kind: "graphic" as const,
  })),
  ...onGrounds("section type shape and ink rules", "foreground", "graphic"),
  { label: "legend swatch (subtle) on the page", fg: "subtle", bg: "background", kind: "graphic" },
];

export interface ContrastRow {
  theme: Theme;
  label: string;
  kind: PairKind;
  fg: string;
  bg: string;
  ratio: number;
  minimum: number;
  passes: boolean;
}

function paint(tokens: TokenSet, name: string): Paint {
  return parsePaint(resolve(tokens, name));
}

/** A token's colour as sRGB channels (0 to 255), with references followed. For opaque colours. */
export function tokenRgb(tokens: TokenSet, name: string): Rgb {
  return paint(tokens, name).rgb;
}

function rowFor(theme: Theme, tokens: TokenSet, pair: PairSpec): ContrastRow {
  const groundBelow = pair.under === undefined ? null : paint(tokens, pair.under).rgb;
  const bgPaint = paint(tokens, pair.bg);
  const bg = groundBelow === null ? bgPaint.rgb : over(bgPaint, groundBelow);
  const fg = over(paint(tokens, pair.fg), bg);
  const ratio = Math.round(contrastRatio(fg, bg) * 100) / 100;
  const minimum = MINIMUM[pair.kind];
  return { theme, label: pair.label, kind: pair.kind, fg: toHex(fg), bg: toHex(bg), ratio, minimum, passes: ratio >= minimum };
}

const DEFAULT_THEMES: Record<Theme, TokenSet> = { light: themeTokens("light"), dark: themeTokens("dark") };

export function contrastReport(themes: Record<Theme, TokenSet> = DEFAULT_THEMES): ContrastRow[] {
  return (["light", "dark"] as const).flatMap((theme) => PAIRS.map((pair) => rowFor(theme, themes[theme], pair)));
}

export function reportMarkdown(rows: readonly ContrastRow[]): string {
  const failing = rows.filter((row) => !row.passes).length;
  const lines = [
    "# Contrast, both themes (WCAG 2.2 AA)",
    "",
    "Generated from the token values in `tokens.ts` by `contrast.test.ts`; do not edit by hand.",
    "Regenerate after any token change: `npx vitest run src/styles --update`.",
    "",
    `Text needs ${MINIMUM.text}:1; marks, outlines, rings and the pen need ${MINIMUM.graphic}:1. ${rows.length} pairs, ${failing} failing.`,
    "",
    "| Theme | Pair | Foreground | Background | Ratio | Needs | Result |",
    "|---|---|---|---|---|---|---|",
    ...rows.map(
      (row) =>
        `| ${row.theme === "light" ? "Light" : "Dark"} | ${row.label} | \`${row.fg}\` | \`${row.bg}\` | ${row.ratio.toFixed(2)} | ${row.minimum} | ${row.passes ? "pass" : "FAIL"} |`,
    ),
    "",
  ];
  return lines.join("\n");
}
