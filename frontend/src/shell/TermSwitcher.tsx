import { lazy, Suspense } from "react";
import type { Term } from "@/api/hooks/terms";
import { SilentBoundary } from "@/app/SilentBoundary";
import { Skeleton } from "@/components/ui/skeleton";
import { TermKey, termNameClassName } from "./termParts";
import type { TermGateState } from "./useTermGate";

// The menu, and the Radix menu code under it, are needed only when there is a term to choose. Loaded
// on demand, they stay out of the shell's chunk while one term is open (as now).
const TermMenu = lazy(() => import("./TermMenu").then((module) => ({ default: module.TermMenu })));

function PrintedTerm({ label, note }: { label: string; note?: string }) {
  return (
    <>
      <TermKey />
      <span className={termNameClassName}>{label}</span>
      {note !== undefined && <span className="text-small text-muted-foreground">{note}</span>}
    </>
  );
}

interface TermSwitcherProps {
  terms: readonly Term[];
  selected: Term;
}

/**
 * The active term, by label (G-14), and a way to change it without opening Settings (SH-09;
 * DESIGN-SPEC e, Term switcher). With one term it is printed, with "The only term posted"; with
 * more, it is the term menu. Until the menu's code is in, or if it cannot load, the term is printed.
 */
export function TermSwitcher({ terms, selected }: TermSwitcherProps) {
  if (terms.length < 2) return <PrintedTerm label={selected.label} note="The only term posted" />;
  const printed = <PrintedTerm label={selected.label} />;
  return (
    <SilentBoundary name="Term menu" fallback={printed}>
      <Suspense fallback={printed}>
        <TermMenu terms={terms} selected={selected} />
      </Suspense>
    </SilentBoundary>
  );
}

/**
 * What the term block shows in each state of the term gate: the switcher once the term is resolved,
 * the term being saved, a still bar while the terms load, and a word when there is none to show
 * (the page area says why, with Retry).
 */
export function TermBlock({ gate }: { gate: TermGateState }) {
  switch (gate.status) {
    case "ready":
      return <TermSwitcher terms={gate.terms} selected={gate.term} />;
    case "saving":
      return <PrintedTerm label={gate.term.label} />;
    case "loading":
      return (
        <>
          <TermKey />
          <Skeleton className="my-1 h-3 w-24" />
        </>
      );
    case "error":
      return (
        <>
          <TermKey />
          <span className="text-small text-muted-foreground">Not loaded</span>
        </>
      );
    case "noTerms":
      return (
        <>
          <TermKey />
          <span className="text-small text-muted-foreground">None open</span>
        </>
      );
  }
}
