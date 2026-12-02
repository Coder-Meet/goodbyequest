import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useRovingRadio } from "./useRovingRadio";

/**
 * Written choices (DESIGN-SPEC e: option group, segmented control). There is no drawn switch and no
 * pill: a choice is a word, and the chosen word is inverted in ink.
 */

export interface ChoiceOption<V extends string> {
  value: V;
  label: string;
  /** Drawn before the word (the theme picker's ground swatch). */
  leading?: ReactNode;
}

const chosen = "aria-checked:border-ink aria-checked:bg-ink aria-checked:text-ink-foreground aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-ink-foreground";

/** One written option box: 32px (44 on phones), hairline, card ground; chosen is an ink inversion. */
const optionBox = cn(
  "inline-flex h-8 items-center justify-center whitespace-nowrap rounded border border-border bg-card px-2.5 text-dense font-medium text-foreground max-tablet:h-11",
  "transition-colors duration-fast ui-hover:border-input ui-hover:bg-muted",
  chosen,
);

export interface PillGroupProps<V extends string> {
  /** Shown before the options and used as the group's name ("Breadth"). */
  label: string;
  options: readonly ChoiceOption<V>[];
  value: V | null;
  onChange: (value: V) => void;
  className?: string;
}

/** An option group: a 13px label, then written options, one of which is chosen (a radio group). */
export function PillGroup<V extends string>({ label, options, value, onChange, className }: PillGroupProps<V>) {
  const { onKeyDown, optionProps } = useRovingRadio(
    options.map((option) => option.value),
    value,
    onChange,
  );
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      <span aria-hidden="true" className="mr-1.5 text-dense text-muted-foreground">
        {label}
      </span>
      {options.map((option) => (
        <button key={option.value} type="button" className={optionBox} {...optionProps(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export interface TogglePillProps {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  children: string;
  className?: string;
}

/** One written option that is on or off by itself (`aria-pressed`): "Fit to my classes". */
export function TogglePill({ pressed, onPressedChange, children, className }: TogglePillProps) {
  return (
    <button type="button" aria-pressed={pressed} onClick={() => onPressedChange(!pressed)} className={cn(optionBox, className)}>
      {children}
    </button>
  );
}

export interface SegmentedControlProps<V extends string> {
  /** The group's accessible name ("Theme", "View"). */
  label: string;
  options: readonly ChoiceOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** `sm` 28px, `md` 32px, `lg` 44px (the theme picker). Every size is 44px on phones. */
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SEGMENT_SIZE = {
  sm: "h-7 px-2 text-small",
  md: "h-8 min-w-11 px-3 text-dense",
  lg: "h-11 min-w-[104px] justify-start gap-2.5 px-4 text-ui",
} as const;

/**
 * A segmented control (DESIGN-SPEC e): written segments in one bordered box, hairline dividers, the
 * chosen one inverted in ink. System / Light / Dark; Day / Week / Month.
 */
export function SegmentedControl<V extends string>({ label, options, value, onChange, size = "md", className }: SegmentedControlProps<V>) {
  const { onKeyDown, optionProps } = useRovingRadio(
    options.map((option) => option.value),
    value,
    onChange,
  );
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("inline-flex rounded border border-input bg-card", className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={cn(
            "inline-flex items-center justify-center whitespace-nowrap border-l border-border font-medium text-muted-foreground first:border-l-0 max-tablet:h-11",
            "transition-colors duration-fast ui-hover:bg-muted ui-hover:text-foreground",
            // The chosen segment keeps its ink under the pointer too.
            "aria-checked:bg-ink aria-checked:text-ink-foreground aria-checked:ui-hover:bg-ink aria-checked:ui-hover:text-ink-foreground",
            "focus-visible:outline-offset-[-2px]",
            SEGMENT_SIZE[size],
          )}
          {...optionProps(option.value)}
        >
          {option.leading}
          {option.label}
        </button>
      ))}
    </div>
  );
}
