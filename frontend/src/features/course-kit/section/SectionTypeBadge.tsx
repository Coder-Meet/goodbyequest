import { Tag, TypeShape } from "@/components/common/Tag";
import type { Section, SectionType } from "@/domain/section";
import { cn } from "@/lib/cn";
import { sectionCode, typeWord } from "../lib/sectionText";

export interface SectionTypeBadgeProps {
  section: Pick<Section, "type" | "code" | "label">;
  className?: string;
}

/**
 * A section's type as a word and a shape (DESIGN-SPEC b.3, Tag): the code exactly as UW prints it
 * ("LEC 001", "TUT 101", online "LEC 081") on a plate whose top-right corner repeats the type; a
 * test is a dashed outline. A number-only code from the older format reads "Sec 101" on a square
 * plate, with no type guessed. Pointing at it names the type ("Tutorial").
 */
export function SectionTypeBadge({ section, className }: SectionTypeBadgeProps) {
  const word = typeWord(section);
  return (
    <span title={word ?? undefined} className={cn("inline-flex", className)}>
      <Tag label={sectionCode(section)} />
    </span>
  );
}

/** The 14 × 12 shape and the plural word of a group of sections: "Tutorials 4". */
export function SectionTypeHead({ type, word, count }: { type: SectionType; word: string; count: number }) {
  return (
    <span className="inline-flex items-center gap-2 text-dense">
      <TypeShape kind={type} />
      <b className="font-semibold">{word}</b>{" "}
      <span className="font-mono text-data text-muted-foreground tabular">{count}</span>
    </span>
  );
}
