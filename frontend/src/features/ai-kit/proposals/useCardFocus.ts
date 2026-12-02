import { useCallback, useRef } from "react";

export interface CardFocus {
  /** For the card's group, which takes focus with `tabIndex={-1}`. */
  ref: (node: HTMLDivElement | null) => void;
  /**
   * Call as a control starts something that takes it away: Apply and Undo (`swaps`: the card is
   * redrawn as the applied card or back), or removing a row. When focus was in the card it moves
   * to the card's group now, and with `swaps`, to the new card's group once it is drawn.
   */
  hold: (swaps: boolean) => void;
}

/**
 * Keeps keyboard focus in the card when the control that had it goes (G-21). Without this, Apply,
 * Undo and "Remove P1" leave focus on the page body, and a keyboard or screen-reader user starts
 * again from the top. Focus lands on the group itself, so its name ("Applied changes") is read.
 */
export function useCardFocus(): CardFocus {
  const group = useRef<HTMLDivElement | null>(null);
  const moveToNext = useRef(false);

  const ref = useCallback((node: HTMLDivElement | null) => {
    group.current = node;
    if (node === null || !moveToNext.current) return;
    moveToNext.current = false;
    node.focus();
  }, []);

  const hold = useCallback((swaps: boolean) => {
    const node = group.current;
    const inside = node !== null && node.contains(document.activeElement);
    moveToNext.current = swaps && inside;
    if (inside) node.focus();
  }, []);

  return { ref, hold };
}
