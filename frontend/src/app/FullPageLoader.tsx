import { type ReactNode, useContext } from "react";
import { RefreshIcon } from "@/components/common/icons";
import { brand } from "@/content/brand";
import { LoaderFrameContext, type LoaderFrameProps } from "./loaderFrame";
import { plainButton } from "./plainButton";
import { PlainBrandMark, PlainStepper } from "./plainMarks";
import { reloadPage } from "./reload";
import { useTimeoutFlag } from "./useTimeoutFlag";

/** How long the loader waits before it says something is wrong (SH-02). */
export const SLOW_LOAD_MS = 10_000;

interface FullPageLoaderProps {
  /** What Retry does. A reload by default: a sign-in service or a page chunk that never arrived needs a fresh start. */
  onRetry?: () => void;
}

/**
 * Covers the screen while something the whole app needs is loading: the session, or the first
 * page's code, or the home page after a sign-out. After 10 seconds it stops pretending and says what
 * may be wrong, with a way forward (SH-02). The /app route provides the frame it is drawn in (see
 * loaderFrame.ts); elsewhere it is the boot screen.
 */
export function FullPageLoader({ onRetry = reloadPage }: FullPageLoaderProps) {
  const slow = useTimeoutFlag(SLOW_LOAD_MS);
  const Frame = useContext(LoaderFrameContext) ?? BootScreen;
  return <Frame slow={slow} onRetry={onRetry} />;
}

/** "10", set as a figure in the sentence (spec d.1). */
export function SlowLoadSeconds() {
  return <span className="font-mono text-data tabular">{SLOW_LOAD_MS / 1000}</span>;
}

interface LoaderSlowNoticeProps {
  /** What may be wrong, in a sentence. */
  children: ReactNode;
  /** The way forward (`RetryButton`), then any quiet way out ("Back to home"). */
  actions: ReactNode;
}

/** After 10 seconds: what may be wrong, then what to do about it (DESIGN-SPEC f, States: `boot__more`). */
export function LoaderSlowNotice({ children, actions }: LoaderSlowNoticeProps) {
  return (
    <div role="alert" className="grid max-w-[60ch] gap-3.5 pb-5 pt-4">
      <p className="text-body">{children}</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">{actions}</div>
    </div>
  );
}

export function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" className={plainButton.primary} onClick={() => onRetry()}>
      <RefreshIcon />
      Retry
    </button>
  );
}

interface PlainLoaderScreenProps {
  /** What is being waited for, beside the stepper ("Loading…"). */
  status: string;
  /** The 10-second notice, once it is due. */
  children?: ReactNode;
}

/**
 * The loader with no page around it: the mark and one line on the paper ground (prototype `.boot`).
 * The mark says what is loading, so the line stays short. No landmark: the page that follows brings
 * its own `<main>`.
 */
export function PlainLoaderScreen({ status, children }: PlainLoaderScreenProps) {
  return (
    <div className="grid min-h-dvh place-content-center justify-items-start gap-[18px] bg-background px-margin py-6">
      <PlainBrandMark size={40} />
      <p role="status" className="flex min-h-8 items-center gap-2 text-body">
        <PlainStepper />
        {status}
      </p>
      {children}
    </div>
  );
}

/** Before any page's code is in (the router's first load), and outside /app. */
function BootScreen({ slow, onRetry }: LoaderFrameProps) {
  return (
    <PlainLoaderScreen status="Loading…">
      {slow && (
        <LoaderSlowNotice actions={<RetryButton onRetry={onRetry} />}>
          Still loading after <SlowLoadSeconds /> seconds. The connection may be slow, or a browser extension may be blocking part of {brand.name}.
        </LoaderSlowNotice>
      )}
    </PlainLoaderScreen>
  );
}
