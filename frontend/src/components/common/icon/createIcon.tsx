import { forwardRef, type SVGProps } from "react";

/**
 * Draws one of the 40 icons of the design (DESIGN-SPEC g), built from the sheet's three primitives
 * (the cell, the slot and the rule) on a 24px artboard and filled in currentColor. Path data is
 * copied from design/final/assets/icons/*.svg; nothing comes from an icon library.
 *
 * An icon prefixes a word. It stands alone only in the collapsed rail and the phone tab bar, and
 * then it needs a `label` (its accessible name) and a tooltip.
 */

export type IconSize = 16 | 20 | 24;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref" | "children"> {
  /** 16, 20 (the default) or 24px. */
  size?: IconSize;
  /** The accessible name, for an icon that stands alone. Without it the icon is hidden from assistive tech. */
  label?: string;
}

export function createIcon(name: string, path: string) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(({ size = 20, label, className, ...rest }, ref) => (
    <svg
      ref={ref}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      focusable="false"
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-icon={name}
      className={className === undefined ? "shrink-0" : `shrink-0 ${className}`}
      {...rest}
    >
      <path d={path} />
    </svg>
  ));
  Icon.displayName = `Icon(${name})`;
  return Icon;
}
