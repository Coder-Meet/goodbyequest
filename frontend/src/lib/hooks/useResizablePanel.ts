import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState } from "react";

export interface ResizablePanelOptions {
  /** Width in pixels to start from. */
  initial: number;
  min: number;
  max: number;
  /**
   * Which side of the panel the handle is on. "end" (the default) is a panel on the left with its
   * handle on its right edge: dragging right widens it. "start" is a panel on the right.
   */
  edge?: "start" | "end";
  /** Pixels per arrow-key press. */
  step?: number;
  /** Called when a drag or a key press ends with the new width, for saving it. A cancelled drag is not committed. */
  onCommit?: (size: number) => void;
}

export interface ResizeHandleProps {
  role: "separator";
  tabIndex: 0;
  "aria-orientation": "vertical";
  "aria-valuemin": number;
  "aria-valuemax": number;
  "aria-valuenow": number;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: PointerEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

export interface ResizablePanel {
  size: number;
  setSize: (size: number) => void;
  /** Spread on the handle element; give it an accessible name with aria-label. */
  handleProps: ResizeHandleProps;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A panel width the reader can drag or set with the arrow keys, kept between `min` and `max`. */
export function useResizablePanel({
  initial,
  min,
  max,
  edge = "end",
  step = 16,
  onCommit,
}: ResizablePanelOptions): ResizablePanel {
  const [size, setRawSize] = useState(() => clamp(initial, min, max));
  const drag = useRef<{ pointerId: number; startX: number; startSize: number } | null>(null);
  const direction = edge === "end" ? 1 : -1;

  const setSize = useCallback((next: number) => setRawSize(clamp(next, min, max)), [min, max]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, startX: event.clientX, startSize: size };
    },
    [size],
  );

  const sizeAt = useCallback(
    (active: { startX: number; startSize: number }, clientX: number) => clamp(active.startSize + (clientX - active.startX) * direction, min, max),
    [direction, min, max],
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const active = drag.current;
      if (active === null || active.pointerId !== event.pointerId) return;
      setRawSize(sizeAt(active, event.clientX));
    },
    [sizeAt],
  );

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const active = drag.current;
      if (active === null || active.pointerId !== event.pointerId) return;
      drag.current = null;
      event.currentTarget.releasePointerCapture(event.pointerId);
      const next = sizeAt(active, event.clientX);
      setRawSize(next);
      onCommit?.(next);
    },
    [sizeAt, onCommit],
  );

  // The browser took the gesture over (a scroll, a system gesture) or the capture was lost without a
  // pointerup: the drag ends where it began, and nothing is saved. After a pointerup the drag is
  // already over, so the lostpointercapture that follows it does nothing.
  const onPointerCancel = useCallback((event: PointerEvent<HTMLElement>) => {
    const active = drag.current;
    if (active === null || active.pointerId !== event.pointerId) return;
    drag.current = null;
    setRawSize(active.startSize);
  }, []);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const targets: Partial<Record<string, number>> = {
        ArrowRight: size + step * direction,
        ArrowLeft: size - step * direction,
        Home: min,
        End: max,
      };
      const target = targets[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const next = clamp(target, min, max);
      setRawSize(next);
      onCommit?.(next);
    },
    [size, step, direction, min, max, onCommit],
  );

  return {
    size,
    setSize,
    handleProps: {
      role: "separator",
      tabIndex: 0,
      "aria-orientation": "vertical",
      "aria-valuemin": min,
      "aria-valuemax": max,
      "aria-valuenow": size,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture: onPointerCancel,
      onKeyDown,
    },
  };
}
