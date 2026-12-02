/**
 * The pen's strokes (DESIGN-SPEC e, "Pen marks"), ported from design/final/_src/hand.mjs and
 * assets/pen.svg. The strike is a filled outline with pressure; every other mark is a single open
 * stroke drawn at the pen's width.
 *
 * The handwriting is single strokes drawn for this product, letter by letter, not a font. They are
 * placeholders for Meet's own hand: trace "you still enrol there, sorry", "P" and "1" to "9" in the
 * same glyph box (x-height 10, baseline 0, y up) and replace the GLYPHS entries; nothing else changes.
 */

/** Glyph space: y up, baseline 0, x-height 10, ascender 17, descender -8. Advance width, then the path. */
const GLYPHS: Readonly<Record<string, readonly [number, string]>> = {
  o: [8, "M6.6 8.6 C5.6 10.4 2.2 10.6 1 7.4 C-0.2 4.2 1.2 0.2 4 0.1 C6.6 0 7.8 3 7.4 5.8 C7.2 7.6 6.2 9.4 4.6 9.9"],
  e: [7.6, "M0.8 4.8 C2.8 4.9 6.4 5.4 6.8 7.4 C7.1 9.2 5.2 10.4 3.4 9.9 C1.2 9.3 0.2 6.6 0.6 4 C1 1.2 3.2 -0.2 5.2 0.3 C6.2 0.6 6.9 1.3 7.3 2"],
  n: [8, "M0.6 9.8 C0.7 6.5 0.7 3.4 0.8 0 M0.9 6.2 C1.8 8.8 3.6 10.2 5.2 9.8 C6.6 9.4 7 7.8 7 5.6 C7 3.6 7.1 1.6 7.3 0"],
  u: [8, "M0.6 9.8 C0.5 7 0.4 4.6 0.8 2.8 C1.2 0.8 2.8 -0.2 4.4 0.4 C5.8 0.9 6.7 2.6 6.9 4.6 M7 9.8 C7 6.4 7 3.2 7.3 0"],
  r: [6, "M0.6 9.8 C0.7 6.5 0.7 3.4 0.8 0 M0.9 5.8 C1.6 8.6 3.2 10 5.6 9.6"],
  s: [6.8, "M5.9 8.7 C5 10.1 2.6 10.4 1.4 9.3 C0.2 8.2 0.9 6.5 2.8 5.6 C4.8 4.7 6.4 3.6 6 1.8 C5.6 0 2.4 -0.4 0.3 1.3"],
  t: [6.4, "M2.7 15.6 C2.6 11 2.5 6 2.6 2.4 C2.7 0.4 4 -0.2 5.6 0.7 M0 9.5 C2 9.8 4.2 9.8 6.2 9.6"],
  i: [2.6, "M1 9.6 C1 6.4 1 3.2 1.2 0 M1.3 13.6 C1.4 13.9 1.5 14.1 1.6 14.2"],
  l: [4, "M1.6 17 C1.4 12 1.2 6.5 1.2 2.6 C1.2 0.6 2.2 -0.2 3.8 0.5"],
  h: [8, "M0.8 17 C0.7 11 0.6 5.5 0.6 0 M0.7 6.2 C1.6 8.8 3.6 10.2 5.2 9.8 C6.6 9.4 7 7.8 7 5.6 C7 3.6 7.1 1.6 7.3 0"],
  y: [8, "M0.6 9.8 C0.5 7 0.5 4.8 0.9 3 C1.3 1 2.8 0 4.3 0.5 C5.7 1 6.6 2.8 6.8 4.8 M7 9.8 C7 5 7 0 6.8 -3.6 C6.6 -6.6 4.6 -7.8 2.6 -7.2 C1.4 -6.8 0.8 -6 0.5 -5.2"],
  ",": [2.8, "M1.6 1.2 C1.8 0.2 1.6 -1.6 0.2 -3.2"],
  P: [9.4, "M0.8 0 C0.9 5 1 10 1 15 C4 15.6 7.6 15.2 8.4 12.4 C9.2 9.4 6 7.6 1.3 7.8"],
  "1": [5.4, "M0 11.4 C1.4 12.5 2.8 13.8 3.8 15.2 C3.7 10 3.6 5 3.6 0"],
  "2": [7.4, "M0.4 12.6 C1.4 14.8 4.6 15.6 6 13.8 C7.4 12 6.2 9.6 4.4 7.6 C3 6 1.4 3.6 0.2 0.2 C2.4 0.4 4.8 0.2 7 0.4"],
  "3": [7.2, "M0.6 13.4 C2 15.4 5.6 15.6 6.4 13.4 C7 11.6 5.4 9.2 3 9 C5.8 8.8 7.4 6.4 6.8 3.6 C6.2 0.4 2 -0.4 0.2 1.8"],
  "4": [7.8, "M5 0 C5.1 5 5.2 10 5.2 15 C3.4 11.6 1.8 8 0.2 4.6 C2.6 4.8 5 4.8 7.6 4.6"],
  "5": [7.2, "M6.6 15 C4.8 15.1 2.8 15 1.4 15 C1.2 12.8 1 10.8 0.8 8.6 C2.4 9.6 5 9.8 6.4 8 C7.8 6 7 1.6 4.4 0.4 C2.8 -0.2 1 0.4 0 1.6"],
  "6": [7.2, "M5.8 15 C2.6 13.6 0.4 9.4 0.6 5 C0.8 1.4 2.6 -0.2 4.4 0.2 C6.4 0.6 7.2 3 6.8 5 C6.4 7.4 3.6 8.4 1 6.8"],
  "7": [7.6, "M0.2 14.8 C2.6 15 5.2 15 7.4 14.8 C5 10.4 3.4 5.2 2.6 0"],
  "8": [7.2, "M3.8 8.2 C1.4 8.8 0.2 6.4 0.6 4 C1 1.4 2.6 0 4.2 0.2 C6 0.4 7.2 2.2 6.8 4.4 C6.4 6.6 5 7.8 3.8 8.2 C2 8.8 1 10.6 1.4 12.4 C1.8 14.4 3.4 15.4 4.8 15 C6.2 14.6 6.8 13 6.4 11.4 C6 9.6 4.8 8.6 3.8 8.2"],
  "9": [7.2, "M6.6 12.4 C6 14.6 3.4 15.6 1.8 14.4 C0.2 13.2 0.2 10.4 1.8 9.4 C3.6 8.4 6.2 9.4 6.6 12 C6.9 8 6.4 3.6 5.6 0"],
};

const TRACK = 1.5;
const SPACE = 4.4;
const SLANT = 0.12;

/** A small deterministic generator (linear congruential), so a mark with the same seed is drawn the same way every time. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const round2 = (value: number) => Number(value.toFixed(2));

export interface StrokePath {
  viewBox: string;
  d: string;
  width: number;
  height: number;
}

/** Whether every character of `text` has a drawn glyph (letters of the aside, P, the digits, space). */
export function canHandwrite(text: string): boolean {
  return [...text].every((char) => char === " " || char in GLYPHS);
}

/**
 * A phrase in the pen's hand, as one stroke path (draw it with fill none). Each letter gets its own
 * small turn (up to 4°), size (±8%) and drop from the seed, so no two notes match.
 */
export function handwriting(text: string, seed = 7, drift = 1.6): StrokePath {
  const next = random(seed);
  const jitter = (amount: number) => (next() * 2 - 1) * amount;
  const chars = [...text];
  const total = chars.reduce((sum, char) => sum + (char === " " ? SPACE : (GLYPHS[char]?.[0] ?? 6) + TRACK), 0);
  let x = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const strokes: string[] = [];

  for (const char of chars) {
    if (char === " ") {
      x += SPACE + jitter(0.6);
      continue;
    }
    const glyph = GLYPHS[char];
    if (glyph === undefined) throw new Error(`The pen has no stroke for "${char}".`);
    const [width, path] = glyph;
    const scale = 1 + jitter(0.08);
    const turn = (jitter(4) * Math.PI) / 180;
    const dy = jitter(0.7) + (x / total) * drift;
    const dx = jitter(0.35);
    const centre = width / 2;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const place = (px: number, py: number) => {
      const sx = (px - centre) * scale;
      const sy = py * scale;
      const ry = sx * sin + sy * cos;
      const X = sx * cos - sy * sin + centre + x + dx + ry * SLANT;
      const Y = ry + dy;
      minX = Math.min(minX, X);
      maxX = Math.max(maxX, X);
      minY = Math.min(minY, Y);
      maxY = Math.max(maxY, Y);
      return `${round2(X)} ${round2(-Y)}`;
    };
    strokes.push(path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, a: string, b: string) => place(Number(a), Number(b))));
    x += width + TRACK;
  }

  const pad = 1.2;
  const box = [round2(minX - pad), round2(-maxY - pad), round2(maxX - minX + 2 * pad), round2(maxY - minY + 2 * pad)];
  return { viewBox: box.join(" "), d: strokes.join(" "), width: box[2] ?? 0, height: box[3] ?? 0 };
}

/**
 * The strike: one stroke with pressure, in a 240 × 24 box. It lands thin, presses to full width
 * within the first twelfth, rises gently with a small wobble, eases off and lifts with a short hook.
 */
export function strikePath(seed = 3): string {
  const next = random(seed);
  const wobble = [next(), next(), next()].map((value) => value * Math.PI * 2);
  const [w0 = 0, w1 = 0, w2 = 0] = wobble;
  const centre: [number, number, number][] = [];
  const steps = 72;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = 6 + t * 220;
    const lift = t > 0.86 ? ((t - 0.86) / 0.14) ** 2 * 1.4 : 0;
    const y = 16.4 - t * 9.4 + Math.sin(t * 7.3 + w0) * 0.55 + Math.sin(t * 17 + w1) * 0.18 - lift;
    const width =
      t < 0.08 ? 1 + (t / 0.08) ** 0.7 * 4.6 : t < 0.66 ? 5.6 + Math.sin(t * 9 + w2) * 0.6 : 5.6 - ((t - 0.66) / 0.34) ** 1.2 * 4.5;
    centre.push([x, y, width]);
  }
  const [endX, endY] = centre[centre.length - 1] ?? [0, 0];
  const hook = 18;
  for (let i = 1; i <= hook; i++) {
    const s = i / hook;
    centre.push([endX + Math.sin(s * Math.PI * 0.6) * 9 - s * s * 5, endY - 1.2 * s + s * s * 6.4, 1.1 - s * 0.8]);
  }

  const top: string[] = [];
  const bottom: string[] = [];
  centre.forEach(([x, y, width], index) => {
    const [ax, ay] = centre[Math.max(0, index - 1)] ?? [x, y];
    const [bx, by] = centre[Math.min(centre.length - 1, index + 1)] ?? [x, y];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / length;
    const ny = (bx - ax) / length;
    top.push(`${round2(x + (nx * width) / 2)} ${round2(y + (ny * width) / 2)}`);
    bottom.push(`${round2(x - (nx * width) / 2)} ${round2(y - (ny * width) / 2)}`);
  });
  return `M${[...top, ...bottom.reverse()].join("L")}Z`;
}

/** The fixed marks from assets/pen.svg, each in its own unit box. */
export const PEN_STROKES = {
  circle: { viewBox: "0 0 240 100", d: "M54 13C98 3 186 4 222 26C246 41 236 74 196 87C150 101 74 99 34 86C6 77 2 52 18 34C34 16 84 7 140 7C160 7 178 9 190 12" },
  tick: { viewBox: "0 0 44 36", d: "M3 19C7 21 11 25 15 31C21 18 30 8 41 3" },
  arrow: { viewBox: "0 0 120 60", d: "M4 6C34 4 74 14 108 48M92 47L109 49L107 32" },
} as const;
