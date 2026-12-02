import type { Section, SectionType } from "@/domain/section";

type NamedType = Exclude<SectionType, "OTHER">;

const TYPE_WORDS: Readonly<Record<NamedType, readonly [one: string, many: string]>> = {
  LEC: ["Lecture", "Lectures"],
  TUT: ["Tutorial", "Tutorials"],
  LAB: ["Lab", "Labs"],
  SEM: ["Seminar", "Seminars"],
  TST: ["Test", "Tests"],
};

/** "LEC 1" and "LEC 001" are the same section; UW prints three digits. */
const TYPED_CODE = /^([A-Za-z]{3})\s*0*(\d{1,3})$/;

/**
 * The section's code as UW prints it: the type and a three-digit number ("LEC 001", "TUT 101"),
 * also for the earlier "LEC 1" form. A number-only code from the older format keeps the data layer's
 * "Sec 101", and a section with no code its "Class 5607": no type is ever invented.
 */
export function sectionCode(section: Pick<Section, "type" | "code" | "label">): string {
  const match = section.type === null || section.code === null ? null : TYPED_CODE.exec(section.code);
  if (match === null) return section.label;
  const [, prefix = "", digits = ""] = match;
  return `${prefix.toUpperCase()} ${digits.padStart(3, "0")}`;
}

/** "CS 341 LEC 001": how a section is named in sentences, toasts and accessible names. */
export function sectionName(section: Pick<Section, "courseId" | "type" | "code" | "label">): string {
  return `${section.courseId} ${sectionCode(section)}`;
}

/**
 * The type as a word: "Lecture", or "Tutorials" for a group of them. Another component UW sends
 * (PRJ, CLN) is named by its own three letters; a section whose data has no type gets null.
 */
export function typeWord(section: Pick<Section, "type" | "code">, count = 1): string | null {
  if (section.type === null) return null;
  if (section.type === "OTHER") return otherTypePrefix(section.code);
  const [one, many] = TYPE_WORDS[section.type];
  return count === 1 ? one : many;
}

/** The letters an unnamed component starts with ("PRJ 001" → "PRJ"). */
export function otherTypePrefix(code: string | null): string {
  return /^[A-Za-z]+/.exec(code ?? "")?.[0]?.toUpperCase() ?? "Other";
}

/** The number in a section code, for ordering: "TUT 102" → 102. Null when there is none. */
export function sectionNumber(section: Pick<Section, "code">): number | null {
  const digits = /\d+/.exec(section.code ?? "")?.[0];
  return digits === undefined ? null : Number(digits);
}
