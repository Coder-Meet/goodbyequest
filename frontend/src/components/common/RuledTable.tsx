import { createContext, type HTMLAttributes, type ReactNode, useContext } from "react";
import { cn } from "@/lib/cn";

/**
 * Typeset rows on rules (DESIGN-SPEC e, "Table rows at three densities"). Every table opens with a
 * 2px ink rule; heads are mono caps 12 in the subtle ink; rows sit on 1px hairlines. Built with
 * `role="table"`, rows and cells, so a screen reader can move through it as a table.
 */

const Columns = createContext<string | undefined>(undefined);

export interface RuledTableProps extends HTMLAttributes<HTMLDivElement> {
  /** The table's accessible name. */
  label: string;
  /** A CSS grid template shared by the head and every row: "96px minmax(0, 1fr) 88px". */
  columns: string;
}

export function RuledTable({ label, columns, className, children, ...props }: RuledTableProps) {
  return (
    <Columns.Provider value={columns}>
      <div role="table" aria-label={label} className={cn("border-t-2 border-t-ink bg-card", className)} {...props}>
        {children}
      </div>
    </Columns.Provider>
  );
}

const useColumns = () => ({ gridTemplateColumns: useContext(Columns) });

export function RuledHead({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div role="row" style={useColumns()} className={cn("grid min-h-8 items-center gap-3 border-b border-border px-3", className)}>
      {children}
    </div>
  );
}

export function RuledHeadCell({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <span role="columnheader" className={cn("type-label whitespace-nowrap", className)}>
      {children}
    </span>
  );
}

const DENSITY = {
  /** Side panels. */
  compact: "min-h-8",
  /** Sections, settings. */
  standard: "min-h-10",
  /** Courses, watchlist: two lines. */
  rich: "min-h-14 py-2",
} as const;

export interface RuledRowProps extends HTMLAttributes<HTMLDivElement> {
  density?: keyof typeof DENSITY;
  /** Takes the hover ground in 120ms, and its `RowCode` turns to the link colour. */
  interactive?: boolean;
  /** The cobalt tint and a 2px edge in the ring colour. */
  selected?: boolean;
}

export function RuledRow({ density = "standard", interactive = false, selected = false, className, children, ...props }: RuledRowProps) {
  return (
    <div
      role="row"
      style={useColumns()}
      data-selected={selected || undefined}
      className={cn(
        "group relative grid items-center gap-3 border-b border-border px-3 transition-colors duration-fast",
        "focus-visible:outline-offset-[-2px]",
        DENSITY[density],
        interactive && "ui-hover:bg-muted",
        selected && "bg-primary-tint shadow-[inset_2px_0_0_hsl(var(--ring))] [&_.text-subtle]:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function RuledCell({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <span role="cell" className={cn("min-w-0", className)}>
      {children}
    </span>
  );
}

/** A course code in a row: mono 13/500, never wrapped, cobalt while its row is pointed at. */
export function RowCode({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn("whitespace-nowrap font-mono text-data font-medium tabular transition-colors duration-fast group-ui-hover:text-link", className)}>
      {children}
    </span>
  );
}
