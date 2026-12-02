import { Stepper } from "@/components/states/Stepper";

/**
 * The route's loading state (FRONTEND-MAP 5.10). While the next page's code downloads, the router
 * keeps the current page on screen, so a Suspense fallback would never show. This line tells the
 * user the click was taken: a band at the page head's height, drawn over the head of the page being
 * left (a shorter line would cut its title in half). Its own box has no height, so the page under it
 * does not jump when it comes and goes. The live region stays mounted and only its text changes,
 * which is what makes screen readers announce it.
 */
export function PageLoadingStatus({ loading }: { loading: boolean }) {
  return (
    <p role="status" className="sticky top-0 z-20 h-0">
      {loading && (
        <span className="flex min-h-page-head items-center gap-2 border-b border-border bg-background px-margin text-dense text-muted-foreground">
          <Stepper />
          Loading page…
        </span>
      )}
    </p>
  );
}
