import { useEffect, useState } from "react";
import { afterFirstPaint } from "./afterFirstPaint";

/** Calls `start` when it is time; returns the function that cancels the wait. */
export type FirstPaintSchedule = (start: () => void) => () => void;

/** False until the browser has painted once after mounting (tests pass their own schedule), then true. */
export function useAfterFirstPaint(schedule: FirstPaintSchedule = afterFirstPaint): boolean {
  const [started, setStarted] = useState(false);
  useEffect(() => schedule(() => setStarted(true)), [schedule]);
  return started;
}
