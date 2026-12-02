import { RefreshIcon } from "@/components/common/icons";
import { brand } from "@/content/brand";
import { ErrorDetails } from "./ErrorDetails";
import { isChunkLoadError } from "./errorInfo";
import { OutsideHeader } from "./OutsideHeader";
import { plainButton } from "./plainButton";
import { reloadPage } from "./reload";
import { ResetSavedDataButton, ResetSavedDataNote } from "./ResetSavedData";
import { routes } from "./routes";

interface ErrorScreenProps {
  /** What was thrown, for the folded details. Absent when there is nothing to show. */
  error?: unknown;
}

/**
 * The whole app broke (G-19; DESIGN-SPEC f, States: "This page broke."), for failures outside the
 * app shell: what is safe, then Reload page, Go home and Reset saved data on a card under the 2px
 * ink rule. It is what shows when something else broke, so it uses no context, no design-system
 * component and nothing loaded lazily. "Go home" is a plain link: a full load starts clean.
 */
export function ErrorScreen({ error }: ErrorScreenProps) {
  const explanation = isChunkLoadError(error)
    ? `Part of ${brand.name} couldn’t be downloaded, usually because a new version came out or the connection dropped. Reloading fixes it.`
    : "Your schedules, chats and watchlist are saved with your account, not in this browser. Reloading usually fixes it.";

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <OutsideHeader home="document" />
      <main className="grid w-full max-w-[760px] content-start gap-[22px] px-margin pb-16 pt-[clamp(40px,10vh,112px)]">
        <div role="alert" className="grid gap-[22px]">
          <h1 className="type-display text-display-l">This page broke.</h1>
          <p className="max-w-[60ch] text-lede text-muted-foreground max-tablet:text-[1.0625rem] max-tablet:leading-6">{explanation}</p>
        </div>
        <div className="grid gap-3.5 border-t-2 border-t-ink bg-card px-5 pb-5 pt-[18px]">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={plainButton.primary} onClick={() => reloadPage()}>
              <RefreshIcon />
              Reload page
            </button>
            <a className={plainButton.secondary} href={routes.landing()}>
              Go home
            </a>
            <ResetSavedDataButton />
          </div>
          <ResetSavedDataNote />
          {error !== undefined && <ErrorDetails error={error} />}
        </div>
      </main>
    </div>
  );
}
