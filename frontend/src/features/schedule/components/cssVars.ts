import type { CSSProperties } from "react";

/**
 * Inline custom properties (`--start`, `--hours`) for the page's stylesheet. React's style type has
 * no entry for custom properties, though React passes them through to the DOM unchanged; this is the
 * one place that says so to the type checker.
 */
export function cssVars(vars: Readonly<Record<`--${string}`, string | number>>, style: CSSProperties = {}): CSSProperties {
  return { ...style, ...(vars as CSSProperties) };
}
