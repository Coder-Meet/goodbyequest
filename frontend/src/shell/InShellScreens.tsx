import { useSelectedTerm } from "@/api/hooks/terms";
import { describeError } from "@/app/errorInfo";
import { NotFoundBody } from "@/app/NotFoundBody";
import { ResetSavedDataLine } from "@/app/ResetSavedData";
import { routes } from "@/app/routes";
import type { RouteErrorActions } from "@/app/useRouteErrorActions";
import { ArrowLeftIcon, RefreshIcon } from "@/components/common/icons";
import { PageHeader } from "@/components/common/PageHeader";
import { ErrorPanel } from "@/components/states/ErrorState";
import { Button } from "@/components/ui/button";
import { brand } from "@/content/brand";
import { PageOfflineStrip } from "./PageOfflineStrip";

/**
 * The 404 inside the shell (SH-13; DESIGN-SPEC f and m.8, `states-not-found-app`): the page head
 * names it and prints the address, then the way back to AI Chat and the quiet way to Courses.
 */
export function ShellNotFound({ address }: { address: string }) {
  // The term gate holds the pages, this one included, until the term is resolved.
  const termLabel = useSelectedTerm()?.label;
  return (
    <>
      {/* On phones the header above names the page (DESIGN-SPEC e), so the head prints only the address. */}
      <PageHeader
        title="Page not found"
        aside={<span className="truncate font-mono text-data text-muted-foreground">{address}</span>}
        className="max-tablet:[&_h1]:sr-only"
      />
      <PageOfflineStrip />
      <NotFoundBody
        address={address}
        termLabel={termLabel}
        way={{ to: routes.chat(), label: "Go to AI Chat" }}
        alternative={{ to: routes.courses(), label: "Browse courses" }}
      />
    </>
  );
}

/**
 * A page that broke, inside the shell (G-19, SH-14; DESIGN-SPEC f, `states-page-error`): the page's
 * head stays, then the error panel: "Courses didn't load.", what still works, Try again (or Reload
 * when its code could not be downloaded) and Go back, and the raw error folded away.
 */
export function ShellRouteError({ pageName, error, chunkLoadFailed, tryAgain, goBack, reload }: RouteErrorActions & { pageName: string }) {
  // As for the 404: pages render only once the term gate has resolved the term.
  const termLabel = useSelectedTerm()?.label;
  return (
    <>
      <PageHeader title={pageName} aside={termLabel} />
      <PageOfflineStrip />
      <div className="px-margin pb-16 pt-8">
        <ErrorPanel
          title={`${pageName} didn’t load.`}
          details={describeError(error)}
          actions={
            <>
              {chunkLoadFailed ? (
                <Button onClick={() => reload()}>
                  <RefreshIcon />
                  Reload
                </Button>
              ) : (
                <Button onClick={tryAgain}>
                  <RefreshIcon />
                  Try again
                </Button>
              )}
              <Button variant="secondary" onClick={goBack}>
                <ArrowLeftIcon />
                Go back
              </Button>
              {/* A crash caused by a value saved in this browser would come back on every Try again. */}
              {!chunkLoadFailed && (
                <div className="basis-full pt-1">
                  <ResetSavedDataLine />
                </div>
              )}
            </>
          }
        >
          {chunkLoadFailed
            ? `Part of ${brand.name} couldn’t be downloaded, usually because a new version came out or the connection dropped. Reloading fixes it.`
            : "Something broke while drawing this page. Nothing you saved is affected, and the menu, your schedule and your chats still work."}
        </ErrorPanel>
      </div>
    </>
  );
}
