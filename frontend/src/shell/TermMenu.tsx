import type { Term } from "@/api/hooks/terms";
import { ChevronDownIcon } from "@/components/common/icons";
import { Stepper } from "@/components/states/Stepper";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { limits } from "@/content/limits";
import { TermKey, termNameClassName } from "./termParts";
import { useTermSwitch } from "./useTermSwitch";

interface TermMenuProps {
  terms: readonly Term[];
  selected: Term;
}

/**
 * The term block as a button when more than one term is open (DESIGN-SPEC e, Term switcher): it
 * opens the terms as 44px radio rows, the chosen one tinted with the cobalt edge and the default
 * marked, and says that each term keeps its own schedules and watchlist. A menu, so the arrow keys
 * only move between terms: a term is switched (one request) only when one is chosen. While the
 * switch is in flight the block shows the term being switched to, with the stepper.
 *
 * Not modal: a modal menu hides the rest of the page from assistive tech while it is open, yet its
 * controls stay focusable underneath (axe: aria-hidden-focus). Escape, a choice or a click outside
 * closes it either way.
 */
export function TermMenu({ terms, selected }: TermMenuProps) {
  const { value, isPending, switchTo } = useTermSwitch(selected, terms);
  const shown = terms.find((term) => term.code === value) ?? selected;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        disabled={isPending}
        className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded px-2 py-1 text-left transition-colors duration-fast ui-hover:bg-muted disabled:cursor-progress"
      >
        <span className="grid gap-0.5">
          <TermKey />
          <span className={termNameClassName}>{shown.label}</span>
        </span>
        {isPending ? <Stepper /> : <ChevronDownIcon size={16} className="text-muted-foreground" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuRadioGroup value={value} onValueChange={switchTo}>
          {terms.map((term) => (
            <DropdownMenuRadioItem key={term.code} value={term.code}>
              <span className="min-w-0 flex-1 truncate">{term.label}</span>
              {/* A space for the row's name ("Winter 2027 Default"); the flex row draws none. */}
              {term.isDefault && (
                <>
                  {" "}
                  <span className="text-small font-normal text-muted-foreground">Default</span>
                </>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <div className="mt-1.5 border-t border-border px-3.5 pb-1 pt-2 text-small text-muted-foreground">
          Each term keeps its own schedules and its own {limits.watchlistPerTerm} watchlist slots.
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
