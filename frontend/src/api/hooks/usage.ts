import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeUsage, type Usage } from "@/domain/usage";
import { useApiClient } from "../useApiClient";
import { getUsage } from "../endpoints/chat";
import type { ApiError } from "../errors";
import { queryKeys } from "../queryKeys";

const USAGE_STALE_MS = 60_000;

/** The student's AI usage and limits. Every AI send invalidates it. */
export function useUsage(): UseQueryResult<Usage, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.usage(),
    queryFn: async ({ signal }) => normalizeUsage(await getUsage(api, signal)),
    staleTime: USAGE_STALE_MS,
  });
}
