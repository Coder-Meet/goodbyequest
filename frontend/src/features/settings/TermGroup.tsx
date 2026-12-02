import { type Term, useSelectedTerm, useTerms } from "@/api";
import { CheckIcon } from "@/components/common/icons";
import { useRovingRadio } from "@/components/common/useRovingRadio";
import { ErrorState } from "@/components/states/ErrorState";
import { QueryBoundary } from "@/components/states/QueryBoundary";
import { LoadingLine, Stepper } from "@/components/states/Stepper";
import { Skeleton } from "@/components/ui/skeleton";
import { limits } from "@/content/limits";
import { cn } from "@/lib/cn";
import { groupHeadingId, SettingsFoot, SettingsGroup } from "./SettingsLayout";
import { useTermChoice } from "./useTermChoice";

const GROUP_ID = "term";
const FOOT_ID = "term-foot";
const EACH_TERM = `Each term keeps its own schedules and its own ${limits.watchlistPerTerm} watchlist slots.`;

/** Under the list: what a term holds, and when only one is posted, that others will come. */
function footNote(terms: readonly Term[]): string {
  const [first] = terms;
  if (first === undefined) return "No term is posted right now.";
  if (terms.length === 1) return `${first.label} is the only term posted right now; others appear here when they are added. ${EACH_TERM}`;
  return EACH_TERM;
}

interface TermListProps {
  terms: readonly Term[];
  /** The term the app shows now. */
  selectedCode: string | null;
}

/**
 * The open terms as written choices (ST-03, ST-04): the chosen one is the selected row (tint and the
 * cobalt edge) and says "Currently viewing"; the default term says so. While a switch runs, every
 * row is unavailable and the row being switched to shows the stepper.
 */
function TermList({ terms, selectedCode }: TermListProps) {
  const { switchingTo, choose } = useTermChoice(selectedCode);
  const switching = switchingTo !== null;
  const byCode = (code: string) => terms.find((term) => term.code === code);
  const { onKeyDown, optionProps } = useRovingRadio(
    terms.map((term) => term.code),
    selectedCode,
    (code) => {
      const term = byCode(code);
      if (term !== undefined) choose(term);
    },
  );
  const target = switchingTo === null ? undefined : byCode(switchingTo);

  return (
    <>
      <div
        role="radiogroup"
        aria-labelledby={groupHeadingId(GROUP_ID)}
        aria-describedby={FOOT_ID}
        onKeyDown={switching ? undefined : onKeyDown}
        className="border-t-2 border-t-ink"
      >
        {terms.map((term) => {
          const isSelected = term.code === selectedCode;
          const isTarget = term.code === switchingTo;
          return (
            <button
              key={term.code}
              type="button"
              {...optionProps(term.code)}
              aria-disabled={switching || undefined}
              className={cn(
                "grid min-h-[52px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-3 text-left transition-colors duration-fast",
                "focus-visible:outline-offset-[-2px] aria-disabled:cursor-progress",
                isSelected ? "bg-primary-tint shadow-[inset_2px_0_0_hsl(var(--ring))]" : !switching && "ui-hover:bg-muted",
              )}
            >
              <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <CheckIcon size={16} className={cn("shrink-0", !isSelected && "invisible")} />
                <span className="text-[0.9375rem] font-medium">{term.label}</span>
                {term.isDefault && <span className="text-small text-muted-foreground">Default</span>}
              </span>
              {isTarget ? (
                <span aria-hidden="true" className="inline-flex items-center gap-2 text-small text-muted-foreground">
                  <Stepper />
                  Switching…
                </span>
              ) : (
                isSelected && <span className="text-small text-muted-foreground">Currently viewing</span>
              )}
            </button>
          );
        })}
      </div>
      <p role="status" className="sr-only">
        {target === undefined ? "" : `Switching to ${target.label}…`}
      </p>
      <SettingsFoot id={FOOT_ID}>{footNote(terms)}</SettingsFoot>
    </>
  );
}

function TermsLoading() {
  return (
    <div aria-busy="true" className="border-t-2 border-t-ink">
      <div aria-hidden="true" className="flex min-h-[52px] items-center gap-2.5 border-b border-border px-3">
        <Skeleton className="w-4" />
        <Skeleton className="w-[120px]" />
      </div>
      <LoadingLine className="min-h-10 border-b border-border px-3">Loading terms…</LoadingLine>
    </div>
  );
}

/**
 * Which term the app shows (ST-03 to ST-05). The list is the one the app loaded at start (the term
 * gate holds every page until it has it), so this group never asks for it again; a failed load
 * still gets its own error with Retry, in place.
 */
export function TermGroup() {
  const terms = useTerms();
  const selectedCode = useSelectedTerm()?.code ?? null;
  return (
    <SettingsGroup id={GROUP_ID} title="Academic term" note="Which term’s sections, schedules and seat counts you see.">
      <QueryBoundary
        query={terms}
        loading={<TermsLoading />}
        error={({ retry }) => (
          <div className="border-t-2 border-t-ink">
            <ErrorState message="Couldn’t load the term list." onRetry={retry} />
          </div>
        )}
      >
        {(list) => <TermList terms={list.terms} selectedCode={selectedCode} />}
      </QueryBoundary>
    </SettingsGroup>
  );
}
