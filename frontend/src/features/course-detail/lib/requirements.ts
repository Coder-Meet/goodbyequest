import type { Course } from "@/domain/course";

export type RequirementKind = "prerequisites" | "corequisites" | "antirequisites";

export interface Requirement {
  kind: RequirementKind;
  label: string;
  /** As written in the UW calendar. */
  text: string;
}

/** The calendar's own order: what to take first, what to take alongside, what rules a course out. */
const ORDER: readonly RequirementKind[] = ["prerequisites", "corequisites", "antirequisites"];

const LABELS: Readonly<Record<RequirementKind, string>> = {
  prerequisites: "Prerequisites",
  corequisites: "Corequisites",
  antirequisites: "Antirequisites",
};

/** "Prereq:", "Coreq:", "Antireq:" (and their long forms), which UW writes inside one paragraph. */
const MARKER = /\b(pre|co|anti)-?req(?:uisites?)?\s*:/gi;

const MARKER_KIND: Readonly<Record<string, RequirementKind>> = {
  pre: "prerequisites",
  co: "corequisites",
  anti: "antirequisites",
};

/** A piece of text without the separators left between two requirements ("…; Antireq: …"). */
const tidy = (text: string) => text.trim().replace(/[;,]+$/, "").trim();

/** Splits one field's text at every marker; text before the first marker belongs to the field's own kind. */
function* segments(kind: RequirementKind, text: string): Generator<{ kind: RequirementKind; text: string }> {
  let current = kind;
  let from = 0;
  for (const match of text.matchAll(MARKER)) {
    yield { kind: current, text: text.slice(from, match.index) };
    current = MARKER_KIND[(match[1] ?? "").toLowerCase()] ?? current;
    from = match.index + match[0].length;
  }
  yield { kind: current, text: text.slice(from) };
}

/**
 * The course's requirements, one per kind that has any text (CD-11). The backend often puts the
 * whole calendar paragraph in `prerequisites` ("Prereq: CS 240 …. Antireq: CS 231, ECE 406"), so each
 * field is split at its markers and every piece goes under its own label. The same text found in two
 * fields is shown once.
 */
export function requirementsOf(course: Pick<Course, RequirementKind>): Requirement[] {
  const found = new Map<RequirementKind, string[]>();
  for (const kind of ORDER) {
    const text = course[kind];
    if (text === null) continue;
    for (const segment of segments(kind, text)) {
      const piece = tidy(segment.text);
      const pieces = found.get(segment.kind) ?? [];
      if (piece !== "" && !pieces.includes(piece)) found.set(segment.kind, [...pieces, piece]);
    }
  }
  return ORDER.flatMap((kind) => {
    const pieces = found.get(kind);
    return pieces === undefined ? [] : [{ kind, label: LABELS[kind], text: pieces.join(" ") }];
  });
}
