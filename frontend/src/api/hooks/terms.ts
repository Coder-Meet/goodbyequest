import { useMutation, type UseMutationResult, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { z } from "zod";
import { createUserStore } from "@/stores/createUserStore";
import { importLegacyTerm } from "@/stores/legacyMigration";
import { useApiClient } from "../useApiClient";
import { getTerms, selectTerm } from "../endpoints/terms";
import { evenIfUnreadable, readAgain } from "../unreadable";
import { ApiError } from "../errors";
import { queryKeys, termKeyedQueryPrefixes } from "../queryKeys";
import type { TermsResponse } from "../schemas/terms";

export interface Term {
  /** Internal value, for requests only. Show `label` to people. */
  code: string;
  /** Display name, for example "Winter 2027". */
  label: string;
  isDefault: boolean;
}

export interface TermList {
  /** Active terms, in the server's order. */
  terms: Term[];
  /** The signed-in user's saved term, or the server default for an anonymous request. */
  currentTermCode: string;
}

export const termsQueryKey = queryKeys.terms();

const selectedTermStore = createUserStore("term", {
  version: 1,
  schema: z.object({ code: z.string().nullable() }),
  initialState: { code: null },
  // The old app kept one term choice for the whole browser; the first user to sign in after the
  // upgrade inherits it (G-17). Whether it is still active is checked where the term is resolved.
  importLegacy: () => {
    const code = importLegacyTerm();
    return code === null ? undefined : { code };
  },
});

export function toTermList(response: TermsResponse): TermList {
  return {
    terms: response.terms
      .filter((term) => term.is_active)
      .map((term) => ({ code: term.term_code, label: term.label, isDefault: term.is_default })),
    currentTermCode: response.current_term,
  };
}

/**
 * Picks the term to use (G-12): the stored choice if it is still active, else the server's
 * current term, else the default term, else the first one. Null only when no term is active.
 */
export function resolveSelectedTerm(list: TermList, storedCode: string | null): Term | null {
  const byCode = (code: string | null) => list.terms.find((term) => term.code === code);
  return (
    byCode(storedCode) ??
    byCode(list.currentTermCode) ??
    list.terms.find((term) => term.isDefault) ??
    list.terms[0] ??
    null
  );
}

/** The active terms, from GET /api/terms. Loaded once per session; `TermGate` waits for it. */
export function useTerms(): UseQueryResult<TermList, ApiError> {
  const api = useApiClient();
  return useQuery<TermList, ApiError>({
    queryKey: termsQueryKey,
    queryFn: async ({ signal }) => toTermList(await getTerms(api, signal)),
    staleTime: Infinity,
  });
}

/** The term every term-dependent request should use, or null until the terms have loaded. */
export function useSelectedTerm(): Term | null {
  const { data } = useTerms();
  const storedCode = selectedTermStore((state) => state.code);
  return data === undefined ? null : resolveSelectedTerm(data, storedCode);
}

/**
 * Changes the selected term with POST /api/terms/select, which also saves it on the profile so
 * the AI uses the same term. Pessimistic: the choice is stored, and term-keyed data refetched,
 * only after the server accepted it. Silent: the caller words the failure (ST-04).
 */
export function useSelectTerm(): UseMutationResult<Term, ApiError, string> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<Term, ApiError, string>({
    mutationFn: async (code) => {
      // Saved even when its answer cannot be read: the terms are read again instead, and when they
      // cannot be read either (a change to their shape reaches both), the list the student picked
      // from, with the saved term as the current one.
      const list = await evenIfUnreadable<TermList | null>(selectTerm(api, code).then(toTermList), async () => {
        const terms = await readAgain(() => getTerms(api));
        if (terms !== null) return toTermList(terms);
        const shown = queryClient.getQueryData<TermList>(termsQueryKey);
        return shown === undefined ? null : { ...shown, currentTermCode: code };
      });
      const term = list?.terms.find((candidate) => candidate.code === code);
      // The server answered 200 without listing the term it says it selected.
      if (list === null || term === undefined) throw new ApiError({ kind: "contract", status: 200 });
      queryClient.setQueryData(termsQueryKey, list);
      return term;
    },
    onSuccess: (term) => {
      selectedTermStore.setState({ code: term.code });
      // Not awaited: the switch is done once the server agreed; the pages refetch on their own.
      for (const queryKey of termKeyedQueryPrefixes) void queryClient.invalidateQueries({ queryKey });
    },
    meta: { silent: true },
  });
}
