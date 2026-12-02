import { useEffect, useState } from "react";

/**
 * Whole seconds left until `deadline` (ms since the epoch), counting down to 0. It re-renders only
 * when the number changes, at the moment it changes. The clock is first read on mount, so the
 * component that uses it takes a `key` that changes with the deadline.
 */
export function useSecondsLeft(deadline: number): number {
  const [now, setNow] = useState(Date.now);
  const left = Math.max(0, deadline - now);

  useEffect(() => {
    if (left === 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), left % 1000 || 1000);
    return () => clearTimeout(timer);
  }, [left]);

  return Math.ceil(left / 1000);
}

/** "0:24", "1:05": minutes and two-digit seconds, as the resend line prints them. */
export function formatCountdown(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
