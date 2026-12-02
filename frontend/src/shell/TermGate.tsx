import type { ReactNode } from "react";
import { userMessage } from "@/api/errors";
import { RefreshIcon } from "@/components/common/icons";
import { ErrorPanel } from "@/components/states/ErrorState";
import { PageSkeleton } from "@/components/states/Skeletons";
import { Button } from "@/components/ui/button";
import type { TermGateState } from "./useTermGate";

interface TermGateProps {
  /** From `useTermGate()`, called once by the shell, which also feeds the term switcher. */
  gate: TermGateState;
  children: ReactNode;
}

/**
 * Wraps the /app outlet: pages render only once a term is resolved and saved (G-13). Meanwhile the
 * shell stays and the outlet shows the page as a still skeleton that says what it waits for, the
 * error with Retry, or that no term is open (map 5.10, Term). Offline, the shell's own strip sits
 * above these: none of them has a page head to put it under.
 */
export function TermGate({ gate, children }: TermGateProps) {
  switch (gate.status) {
    case "ready":
      return children;
    case "loading":
      return <PageSkeleton label="Loading terms…" />;
    case "saving":
      return <PageSkeleton label={`Setting your term to ${gate.term.label}…`} />;
    case "error":
      return (
        <div className="px-margin pb-16 pt-8">
          <ErrorPanel
            title="Couldn’t load the terms."
            actions={
              <Button onClick={gate.retry}>
                <RefreshIcon />
                Retry
              </Button>
            }
          >
            {userMessage(gate.error)} Pages wait for the term; the menu still works.
          </ErrorPanel>
        </div>
      );
    case "noTerms":
      return (
        <div className="grid justify-items-start gap-2 px-margin pb-16 pt-8">
          <h1 className="text-title-3">No term is open for planning.</h1>
          <p className="max-w-[60ch] text-dense text-muted-foreground">Check back soon.</p>
        </div>
      );
  }
}
