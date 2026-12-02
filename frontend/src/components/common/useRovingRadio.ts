import { type KeyboardEvent, useRef } from "react";

/**
 * Keyboard behaviour for a group of written options that act as radios: Tab reaches the chosen one
 * (or the first), the arrow keys move and choose, Home and End jump to the ends.
 */
export function useRovingRadio<V extends string>(values: readonly V[], value: V | null, onChange: (value: V) => void) {
  const buttons = useRef(new Map<V, HTMLButtonElement>());
  const focusable = value !== null && values.includes(value) ? value : values[0];

  const choose = (next: V | undefined) => {
    if (next === undefined) return;
    onChange(next);
    buttons.current.get(next)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const index = focusable === undefined ? -1 : values.indexOf(focusable);
    const moves: Partial<Record<string, V | undefined>> = {
      ArrowRight: values[(index + 1) % values.length],
      ArrowDown: values[(index + 1) % values.length],
      ArrowLeft: values[(index - 1 + values.length) % values.length],
      ArrowUp: values[(index - 1 + values.length) % values.length],
      Home: values[0],
      End: values[values.length - 1],
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    choose(moves[event.key]);
  };

  /** Props for the option that stands for `option`. */
  const optionProps = (option: V) => ({
    ref: (element: HTMLButtonElement | null) => {
      if (element === null) buttons.current.delete(option);
      else buttons.current.set(option, element);
    },
    role: "radio" as const,
    "aria-checked": option === value,
    tabIndex: option === focusable ? 0 : -1,
    onClick: () => onChange(option),
  });

  return { onKeyDown, optionProps };
}
