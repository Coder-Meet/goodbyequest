import { cn } from "@/lib/cn";

/**
 * Section types (DESIGN-SPEC b.3). Lectures and any other component UW sends (PRJ, CLN, STU) are
 * square; a tutorial's top-right corner is rounded, a lab's clipped, a seminar's notched, and a test
 * is a dashed outline. The three letters carry the type for everyone; the corner repeats it.
 */
export type SectionKind = "LEC" | "TUT" | "LAB" | "SEM" | "TST" | "OTHER";

/** The type a section label starts with: "TUT 101" is a tutorial, "PRJ 001" another kind. */
export function sectionKindOf(label: string): SectionKind {
  const prefix = label.trim().slice(0, 3).toUpperCase();
  return prefix === "LEC" || prefix === "TUT" || prefix === "LAB" || prefix === "SEM" || prefix === "TST" ? prefix : "OTHER";
}

const PLATE_CORNER: Record<SectionKind, string> = {
  LEC: "",
  OTHER: "",
  TUT: "rounded-tr-[9px]",
  LAB: "[clip-path:polygon(0_0,calc(100%-8px)_0,100%_8px,100%_100%,0_100%)]",
  SEM: "[clip-path:polygon(0_0,calc(100%-7px)_0,calc(100%-7px)_7px,100%_7px,100%_100%,0_100%)]",
  TST: "",
};

/**
 * A section tag (DESIGN-SPEC e, Tag): the type and number exactly as UW sends them ("LEC 001",
 * "TUT 101", online "LEC 081") in mono on a translucent ink plate whose top-right corner is the type.
 * A bare number from old data reads "Sec 101" on a square plate.
 */
export function Tag({ label, className }: { label: string; className?: string }) {
  const bare = /^\d+$/.test(label.trim());
  const kind = bare ? "LEC" : sectionKindOf(label);
  return (
    <span
      data-kind={kind}
      className={cn(
        "inline-flex h-[22px] items-center whitespace-nowrap pl-[7px] pr-[9px] font-mono text-small font-medium leading-none text-foreground tabular",
        kind === "TST" ? "border-[1.5px] border-dashed border-input pl-[5.5px] pr-[7.5px]" : "bg-[var(--tag-plate)]",
        PLATE_CORNER[kind],
        className,
      )}
    >
      {bare ? `Sec ${label.trim()}` : label}
    </span>
  );
}

const SHAPE_CORNER: Record<SectionKind, string> = {
  LEC: "bg-muted-foreground",
  OTHER: "bg-muted-foreground",
  TUT: "bg-muted-foreground rounded-tr-[7px]",
  LAB: "bg-muted-foreground [clip-path:polygon(0_0,8px_0,100%_6px,100%_100%,0_100%)]",
  SEM: "bg-muted-foreground [clip-path:polygon(0_0,8px_0,8px_5px,100%_5px,100%_100%,0_100%)]",
  TST: "border-[1.5px] border-dashed border-muted-foreground",
};

/** The type's corner at legend and group-head size (14 × 12), beside its word ("Tutorials 4"). */
export function TypeShape({ kind, className }: { kind: SectionKind; className?: string }) {
  return <span aria-hidden="true" data-kind={kind} className={cn("inline-block h-3 w-3.5 shrink-0", SHAPE_CORNER[kind], className)} />;
}
