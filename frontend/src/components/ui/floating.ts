import { useRef } from "react";

/**
 * Class lists shared by everything that floats (DESIGN-SPEC e and h): the one shadow in the system,
 * square corners, the popover ground, and the motion each kind of float uses. Reduced motion turns
 * the durations to zero; dialogs and sheets then only fade (120ms, linear).
 */

/** Menus, popovers, the select list: a 4px rise in 200ms, out in 120ms. */
export const floatingSurface =
  // A long schedule name in a menu row wraps, breaking inside itself only when it must (ruling B).
  "z-50 border border-border bg-popover text-popover-foreground shadow-float outline-none [overflow-wrap:anywhere] data-[state=open]:animate-rise data-[state=closed]:animate-sink";

/** Behind dialogs and sheets. */
export const scrim =
  "fixed inset-0 z-50 bg-[var(--scrim)] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out";

/**
 * A dialog: opacity and 8px in 320ms; on phones it slides up as a bottom sheet. The phone slide is
 * `motion-safe:` so that, under reduced motion, it cannot outrank the fade by where Tailwind happens
 * to emit the two media queries.
 */
export const dialogMotion = [
  "data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out",
  "max-tablet:motion-safe:data-[state=open]:animate-sheet-in-bottom max-tablet:motion-safe:data-[state=closed]:animate-sheet-out-bottom",
  "motion-reduce:data-[state=open]:animate-fade-in-reduced motion-reduce:data-[state=closed]:animate-fade-out-reduced",
].join(" ");

/** A row in a menu or list: 44px, the hover ground when highlighted. */
export const menuRow =
  "relative flex min-h-11 cursor-default select-none items-center gap-2 px-3.5 py-1 text-ui font-medium outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-muted data-[disabled]:text-subtle [&_svg]:size-4 [&_svg]:shrink-0";

/**
 * Focus goes back where it was when a dialog or sheet closes, also when it was opened from code
 * rather than by a Radix trigger (Radix then sends it to the page body). Spread the result on the
 * Radix content element.
 */
export function useReturnFocus(handlers: { onOpenAutoFocus?: (event: Event) => void; onCloseAutoFocus?: (event: Event) => void }) {
  const previous = useRef<HTMLElement | null>(null);
  const { onOpenAutoFocus, onCloseAutoFocus } = handlers;
  return {
    // Runs as the dialog opens, before Radix moves focus into it: the opener still has focus.
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement;
      previous.current = active instanceof HTMLElement && active !== document.body ? active : null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event);
      const target = previous.current;
      if (event.defaultPrevented || target === null || !target.isConnected) return;
      event.preventDefault();
      target.focus();
    },
  };
}
