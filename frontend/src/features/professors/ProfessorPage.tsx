import "./professors.css";
import { useParams } from "react-router-dom";
import { type Term, useFailureWhileRetrying, useProfessor, userMessage, useSelectedTerm } from "@/api";
import { parseProfessorId } from "@/domain/professor";
import { ProfessorFailed, ProfessorLoading, ProfessorNotFound } from "./components/ProfessorStates";
import { ProfessorView } from "./ProfessorView";

/**
 * A professor's page (`/app/professors/:professorId`; map 2.9, DESIGN-SPEC f Professor): their UW
 * Flow and RateMyProfessors figures, the courses they have reviews for, and the reviews. An id that
 * is not a number is not found without asking the server (PR-02). The page is keyed by professor, so
 * opening another one starts fresh.
 */
export function Component() {
  const { professorId: param } = useParams();
  const term = useSelectedTerm();
  const professorId = parseProfessorId(param);
  // The term gate holds every /app page until the term is resolved, so this is never null on screen.
  if (term === null) return null;
  if (professorId === null) return <ProfessorNotFound />;
  return <ProfessorScreen key={professorId} professorId={professorId} term={term} />;
}

/** The professor once loaded; until then, the state the request is in (PR-01; map 5.10). */
function ProfessorScreen({ professorId, term }: { professorId: number; term: Term }) {
  const professor = useProfessor(professorId);
  const { failure, retrying } = useFailureWhileRetrying(professor);
  if (professor.data !== undefined) return <ProfessorView professor={professor.data} term={term} dataUpdatedAt={professor.dataUpdatedAt} />;
  if (failure === null) return <ProfessorLoading />;
  if (failure.kind === "not_found") return <ProfessorNotFound />;
  return <ProfessorFailed message={userMessage(failure)} onRetry={() => void professor.refetch()} retrying={retrying} />;
}
