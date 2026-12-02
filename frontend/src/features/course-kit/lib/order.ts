import type { Section, SectionType } from "@/domain/section";
import { otherTypePrefix, sectionNumber, typeWord } from "./sectionText";

/** UW's order (DESIGN-SPEC e, Section row): lectures first, tests last, then the number. */
const TYPE_RANK: Readonly<Record<SectionType, number>> = { LEC: 0, SEM: 1, LAB: 2, TUT: 3, TST: 4, OTHER: 5 };
/** Sections whose data carries only a number sort after every typed one (in practice, all or none are). */
const UNTYPED_RANK = 6;

const rankOf = (section: Section) => (section.type === null ? UNTYPED_RANK : TYPE_RANK[section.type]);

export function compareSections(a: Section, b: Section): number {
  return (
    rankOf(a) - rankOf(b) ||
    (sectionNumber(a) ?? Number.MAX_SAFE_INTEGER) - (sectionNumber(b) ?? Number.MAX_SAFE_INTEGER) ||
    a.classNumber - b.classNumber
  );
}

export function sortSections(sections: readonly Section[]): Section[] {
  return [...sections].sort(compareSections);
}

export interface SectionGroup {
  /** Stable across renders: the type, or the component's letters for one UW sends that has no name here. */
  key: string;
  /** The type the group's shape is drawn for; null for sections whose data has no type. */
  type: SectionType | null;
  /** "Lectures", "Test", "PRJ"; null for untyped sections, which get no group head. */
  word: string | null;
  sections: Section[];
}

function groupKey(section: Section): string {
  if (section.type === null) return "untyped";
  return section.type === "OTHER" ? `OTHER:${otherTypePrefix(section.code)}` : section.type;
}

/**
 * Sorted sections in groups of one type each, in UW's order ("Lectures 4", "Tutorials 4", "Test 1").
 * Another component UW sends gets a group per three-letter code.
 */
export function groupSections(sections: readonly Section[]): SectionGroup[] {
  const groups = new Map<string, SectionGroup>();
  for (const section of sortSections(sections)) {
    const key = groupKey(section);
    const group = groups.get(key) ?? { key, type: section.type, word: null, sections: [] };
    group.sections.push(section);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const [first] = group.sections;
    return { ...group, word: first === undefined ? null : typeWord(first, group.sections.length) };
  });
}
