import { useEffect, useState } from "react";
import { appliedWhen, JUST_NOW_MS } from "./proposalCopy";

/** When an apply happened, for a card on screen: "just now" turns into "at 10:23" once the minute is up. */
export function useAppliedWhen(at: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const left = at + JUST_NOW_MS - Date.now();
    if (left <= 0) return undefined;
    const timer = window.setTimeout(() => setNow(Date.now()), left);
    return () => window.clearTimeout(timer);
  }, [at]);
  return appliedWhen(at, now);
}
