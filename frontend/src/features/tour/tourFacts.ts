import { type Term, useSelectedTerm, useTerms } from "@/api";
import { flags } from "@/config/flags";
import { termFromCode } from "@/domain/terms";
import type { TourFacts } from "./steps";

/** Codes are `1YYT`, so a later term has a larger code. A code that is not a term sorts last. */
function chronological(code: string): number {
  return termFromCode(code) === null ? -1 : Number(code);
}

/** The labels of the active terms, newest first (TO-16: the last card names the newest). */
function newestFirst(terms: readonly Term[]): string[] {
  return [...terms].sort((a, b) => chronological(b.code) - chronological(a.code)).map((term) => term.label);
}

/** What the cards may state: the terms the shell has loaded, and the catalogue's size once known. */
export function useTourFacts(courseCount: number | null): TourFacts {
  const terms = useTerms().data?.terms ?? [];
  const selected = useSelectedTerm();
  return {
    selectedTerm: selected?.label ?? null,
    postedTerms: newestFirst(terms),
    courseCount,
    scheduleAi: flags.scheduleAi,
  };
}
