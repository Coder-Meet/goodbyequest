import { ChevronDownIcon } from "@/components/common/icons";
import { describeError } from "./errorInfo";

/**
 * The raw error, folded away under "Error details" (G-19; DESIGN-SPEC e, Error state): useful when
 * someone reports a problem, never in the way. The chevron turns when it opens.
 */
export function ErrorDetails({ error }: { error: unknown }) {
  return (
    <details className="group border-t border-border pt-2.5">
      <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-dense font-medium max-tablet:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon size={16} className="transition-transform duration-base ease-settle group-open:rotate-180" />
        Error details
      </summary>
      <pre className="mt-2 overflow-x-auto whitespace-pre bg-muted px-3 py-2.5 font-mono text-small">{describeError(error)}</pre>
    </details>
  );
}
