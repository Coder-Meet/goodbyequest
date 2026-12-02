import { useEffect, useState } from "react";
import { Stepper } from "@/components/states/Stepper";
import { cn } from "@/lib/cn";

/** "0:14", "12:03", "1:02:09". */
export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

const secondsSince = (since: number) => Math.max(0, Math.floor((Date.now() - since) / 1000));

/** Whole seconds since `since` (milliseconds since the epoch), counted up once a second. */
function useElapsedSeconds(since: number): number {
  const [seconds, setSeconds] = useState(() => secondsSince(since));
  useEffect(() => {
    const tick = () => setSeconds(secondsSince(since));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  return seconds;
}

/**
 * The honest wait (CH-16; spec e, Message): the stepper, "Waiting for a reply", and the time since
 * the question went, counting up. No scripted "thinking" steps. Announced once; the clock is not.
 */
export function WaitingIndicator({ since, label, className }: { since: number; label: string; className?: string }) {
  const seconds = useElapsedSeconds(since);
  return (
    <p className={cn("flex items-center gap-1.5 text-small text-muted-foreground", className)}>
      <span role="status" className="inline-flex items-center gap-1.5">
        <Stepper />
        {label}
      </span>
      <span aria-hidden="true">·</span>
      <span aria-hidden="true" className="font-mono tabular">
        {formatElapsed(seconds)}
      </span>
    </p>
  );
}
