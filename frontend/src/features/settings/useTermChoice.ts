import { useCallback } from "react";
import { type Term, userMessage, useSelectTerm } from "@/api";
import { notify } from "@/lib/notify";

interface TermChoice {
  /** The term being switched to while the request runs, else null. */
  switchingTo: string | null;
  choose: (term: Term) => void;
}

/**
 * Switching term from Settings (ST-04). Pessimistic, like every term change: the app follows once
 * the server has saved the choice, and on failure nothing moves. The data hook is silent, so the
 * words are here. The toasts are posted from the request's promise, so they still appear when the
 * student has left Settings meanwhile.
 */
export function useTermChoice(selectedCode: string | null): TermChoice {
  const { mutateAsync, isPending, variables } = useSelectTerm();

  const choose = useCallback(
    (term: Term) => {
      if (isPending || term.code === selectedCode) return;
      mutateAsync(term.code).then(
        (saved) => notify.success(`Switched to ${saved.label}. Course data will now show sections for this term.`),
        (error: unknown) => notify.error(`Failed to update term. ${userMessage(error)}`),
      );
    },
    [isPending, selectedCode, mutateAsync],
  );

  return { switchingTo: isPending && variables !== undefined ? variables : null, choose };
}
