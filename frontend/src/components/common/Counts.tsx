import { cn } from "@/lib/cn";

/**
 * The small printed counters (DESIGN-SPEC e, "Counts and tags"). Numbers appear only where there is
 * an order or a reference: a proposal's P-number, a conflict's number, slots used.
 */

/** A proposal's number as printed in a card or a head: a dashed tag, never circled. Solid once applied. */
export function ProposalTag({ number, applied = false, className }: { number: number; applied?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-grid h-[22px] min-w-7 shrink-0 place-items-center border-[1.5px] px-[5px] font-mono text-small font-semibold leading-none",
        applied ? "border-solid border-border text-muted-foreground" : "border-dashed border-muted-foreground text-foreground",
        className,
      )}
    >
      P{number}
    </span>
  );
}

/** A conflict's number: "01" on the conflict colour, 20px. Used with its sentence, never alone. */
export function ConflictTag({ number, className }: { number: number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-grid h-5 min-w-[26px] shrink-0 place-items-center bg-conflict px-1 font-mono text-small font-semibold leading-none text-conflict-foreground",
        className,
      )}
    >
      {String(number).padStart(2, "0")}
    </span>
  );
}

/**
 * Slots used out of a fixed number, drawn as the sheet's slot glyph ("4 of 5 slots" on the
 * watchlist), with the numbers beside it.
 */
export function SlotMeter({ used, total, className }: { used: number; total: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <span aria-hidden="true" className="inline-flex items-center gap-[3px]">
        {Array.from({ length: total }, (_, slot) => (
          <span
            key={slot}
            className={cn("inline-block h-3 w-[7px]", slot < used ? "bg-current" : "shadow-[inset_0_0_0_1.5px_currentColor]")}
          />
        ))}
      </span>
      <span aria-hidden="true" className="font-mono text-data font-medium tabular">
        {used}/{total}
      </span>
      <span className="sr-only">
        {used} of {total} used
      </span>
    </span>
  );
}

/** A keycap: "/" beside the search box on desktops. */
export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-grid h-6 min-w-6 place-items-center rounded border border-b-2 border-border bg-card px-1.5 font-mono text-small font-medium leading-none text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
