import { useOnlineStatus } from "@/lib/hooks/useOnlineStatus";
import { useAppShellMounted } from "@/shell/appShellPresence";

/**
 * The app-wide offline notice (G-26), for the pages outside the app shell: the offline strip (ink
 * ground, a dashed mark, what pauses; DESIGN-SPEC f, States) along the bottom of the screen.
 * Requests do not fail meanwhile; the query client pauses them. Inside the shell the strip sits
 * under the page's head (`PageOfflineStrip`), so this one steps aside.
 *
 * It prints no time: out here nothing says how old the page's data is. The same strip as
 * `OfflineStrip` in `@/components/states/OfflineBanner`, without `cn`, because this is in the first
 * load (see plainButton.ts). The live region is always mounted, so a screen reader announces the
 * strip when it appears.
 */
export function OfflineBanner() {
  const online = useOnlineStatus();
  const shellOnScreen = useAppShellMounted();
  return (
    <div role="status">
      {!online && !shellOnScreen && (
        <div className="fixed inset-x-0 bottom-0 z-50 flex min-h-11 items-start gap-2.5 bg-ink px-margin py-2 text-ui text-ink-foreground">
          <span aria-hidden="true" className="mt-1.5 size-[9px] shrink-0 outline-dashed outline-[1.5px] -outline-offset-[1.5px] outline-current" />
          <p>You’re offline. Search, seat counts and chat pause until you’re back.</p>
        </div>
      )}
    </div>
  );
}
