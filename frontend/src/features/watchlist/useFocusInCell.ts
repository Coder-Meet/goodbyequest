import { useCallback, useEffect, useRef } from "react";

/**
 * Keeps the keyboard in a table cell whose control is swapped by its own action: "Notify me" turns
 * into "Turning on…" (disabled, which drops focus to the page) and then into "Alert on · Turn off".
 * Arm it when the action starts; once `busy` ends, focus goes to the cell's first control, whichever
 * that is by then (the old one again if the action failed), unless it has gone somewhere else.
 */
export function useFocusInCell<T extends HTMLElement>(busy: boolean) {
  const cell = useRef<T | null>(null);
  const armed = useRef(false);
  const wasBusy = useRef(busy);

  useEffect(() => {
    if (wasBusy.current && !busy && armed.current) {
      armed.current = false;
      const focusLost = document.activeElement === null || document.activeElement === document.body;
      if (focusLost) cell.current?.querySelector<HTMLElement>("button:not(:disabled), a[href]")?.focus();
    }
    wasBusy.current = busy;
  }, [busy]);

  const ref = useCallback((node: T | null) => {
    cell.current = node;
  }, []);
  const arm = useCallback(() => {
    armed.current = true;
  }, []);

  return { ref, arm };
}
