import { useCallback, useEffect, useRef } from "react";

/**
 * Keeps the keyboard's place through an action that swaps its control: "Watch" becomes "Watching",
 * "Schedule" becomes "Remove", and a control is disabled while it works, which drops focus to the
 * page. Arm it when the action starts; when `busy` ends, focus goes to whichever control `ref` is on
 * by then (the new one, or the old one again if the action failed).
 */
export function useFocusAfterAction<T extends HTMLElement>(busy: boolean) {
  const element = useRef<T | null>(null);
  const armed = useRef(false);
  const wasBusy = useRef(busy);

  useEffect(() => {
    if (wasBusy.current && !busy && armed.current) {
      armed.current = false;
      element.current?.focus();
    }
    wasBusy.current = busy;
  }, [busy]);

  const ref = useCallback((node: T | null) => {
    element.current = node;
  }, []);
  const arm = useCallback(() => {
    armed.current = true;
  }, []);

  return { ref, arm };
}
