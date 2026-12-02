import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface StatTileProps {
  label: string;
  /** The figure, set in mono: "$0.00", "13", "58,214". */
  value: string;
  /** Muted after the figure: "of $5.00", "messages". */
  unit?: string;
  /** Under the figure: a meter, or a status word for a caution. */
  children?: ReactNode;
  className?: string;
}

/** A figure with its label, printed on the sheet: no box, no tint (Settings, AI usage). */
export function StatTile({ label, value, unit, children, className }: StatTileProps) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <p className="text-dense font-medium text-muted-foreground">{label}</p>
      <div className="grid gap-2">
        <p className="font-mono text-title-3 font-medium tabular">
          {value}
          {unit !== undefined && <span className="ml-1.5 font-sans text-ui font-normal text-subtle">{unit}</span>}
        </p>
        {children}
      </div>
    </div>
  );
}
