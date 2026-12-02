import { useCallback } from "react";
import { userMessage } from "@/api/errors";
import { type Term, useSelectTerm } from "@/api/hooks/terms";
import { notify } from "@/lib/notify";

interface TermSwitch {
  /** The code to show as chosen: the one being switched to while the switch is in flight. */
  value: string;
  isPending: boolean;
  switchTo: (code: string) => void;
}

/**
 * Switching term from the shell (SH-09). Pessimistic, like every term change: the pages follow
 * once the server has accepted it. The hook does not word failures, so this does.
 */
export function useTermSwitch(selected: Term, terms: readonly Term[]): TermSwitch {
  const { mutate, isPending, variables } = useSelectTerm();

  const switchTo = useCallback(
    (code: string) => {
      const target = terms.find((term) => term.code === code);
      if (target === undefined || code === selected.code) return;
      mutate(code, {
        onError: (error) => notify.error(`Couldn’t switch to ${target.label}. ${userMessage(error)}`),
      });
    },
    [terms, selected.code, mutate],
  );

  return { value: isPending && variables !== undefined ? variables : selected.code, isPending, switchTo };
}
