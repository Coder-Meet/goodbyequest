import { useEffect, useState } from "react";

/**
 * True once `active` has stayed true for `delayMs` without a break, false again as soon as it
 * goes false. A card scrolled past in a flick never settles, so it never fetches (CO-25).
 */
export function useDwell(active: boolean, delayMs: number): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!active) {
      setSettled(false);
      return;
    }
    const timer = setTimeout(() => setSettled(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, delayMs]);
  return active && settled;
}
