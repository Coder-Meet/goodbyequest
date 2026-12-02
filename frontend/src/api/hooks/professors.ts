import { skipToken, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeProfessor, type Professor } from "@/domain/professor";
import { useApiClient } from "../useApiClient";
import { getProfessor } from "../endpoints/professors";
import type { ApiError } from "../errors";
import { queryKeys } from "../queryKeys";

const PROFESSOR_STALE_MS = 5 * 60_000;

/**
 * A professor's page. Pass the id from `parseProfessorId`: null (an id that is not a positive
 * whole number) sends nothing, so `/app/professors/abc` never reaches the API (PR-02).
 */
export function useProfessor(professorId: number | null): UseQueryResult<Professor, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.professor(professorId),
    queryFn:
      professorId === null
        ? skipToken
        : async ({ signal }) => normalizeProfessor(await getProfessor(api, professorId, signal)),
    staleTime: PROFESSOR_STALE_MS,
  });
}
