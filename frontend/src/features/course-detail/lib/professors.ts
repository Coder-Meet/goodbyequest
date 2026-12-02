import type { CourseProfessor, RmpRatings } from "@/domain/professor";

export interface CourseTeachers {
  /** People, in the order the course's reviews name them. */
  named: CourseProfessor[];
  /** UW Flow ratings filed under the placeholder "Unknown", which is not a person (CD-20). */
  unnamedRatings: number;
}

export function courseTeachers(professors: readonly CourseProfessor[]): CourseTeachers {
  return {
    named: professors.filter((professor) => !professor.isPlaceholder),
    unnamedRatings: professors.filter((professor) => professor.isPlaceholder).reduce((total, professor) => total + professor.uwflowCount, 0),
  };
}

/** One printed RateMyProfessors figure: the words around it and the figure itself, set in mono. */
export interface RmpPart {
  key: "rating" | "difficulty" | "takeAgain";
  before: string;
  figure: string;
  after: string;
}

/**
 * The RateMyProfessors figures in print order: "4.4/5 · difficulty 4.0/5 · 86% would take again".
 * Each only when the data has it; an unknown take-again share (sent as -1) is already null in the
 * view model, so it is left out (CD-20). Empty when there is no RateMyProfessors rating at all.
 */
export function rmpParts(rmp: RmpRatings): RmpPart[] {
  if (rmp.rating === null) return [];
  const parts: RmpPart[] = [{ key: "rating", before: "", figure: rmp.rating.toFixed(1), after: "/5" }];
  if (rmp.difficulty !== null) parts.push({ key: "difficulty", before: "difficulty ", figure: rmp.difficulty.toFixed(1), after: "/5" });
  if (rmp.wouldTakeAgainPercent !== null) {
    parts.push({ key: "takeAgain", before: "", figure: `${Math.round(rmp.wouldTakeAgainPercent)}%`, after: " would take again" });
  }
  return parts;
}
