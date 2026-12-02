import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** A ruled list of keys and values (Settings, facts): 44px rows on hairlines. */
export function KeyValueList({ className, children }: { className?: string; children: ReactNode }) {
  return <dl className={cn("grid", className)}>{children}</dl>;
}

export interface KeyValueRowProps {
  label: ReactNode;
  /** A 12px line under the key. */
  note?: string;
  children: ReactNode;
  /** At the right: "Replay tour", "Sign out". */
  action?: ReactNode;
  className?: string;
}

export function KeyValueRow({ label, note, children, action, className }: KeyValueRowProps) {
  return (
    <div
      className={cn(
        "grid min-h-11 items-baseline gap-x-4 gap-y-0.5 border-b border-border py-2.5",
        action === undefined ? "grid-cols-[minmax(140px,1fr)_minmax(0,2fr)]" : "grid-cols-[180px_minmax(0,1fr)_auto] items-center",
        "max-tablet:grid-cols-[minmax(0,1fr)_auto]",
        className,
      )}
    >
      <dt className="grid gap-0.5 font-medium">
        {label}
        {note !== undefined && <span className="text-small font-normal text-muted-foreground">{note}</span>}
      </dt>
      <dd className="min-w-0 max-tablet:col-start-1">{children}</dd>
      {action !== undefined && <dd className="flex items-center justify-end gap-2.5 max-tablet:col-start-2 max-tablet:row-span-2 max-tablet:row-start-1">{action}</dd>}
    </div>
  );
}
