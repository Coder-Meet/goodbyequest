import type { ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MAIN_CONTENT_ID, SkipLink } from "./SkipLink";
import { TabBarNav } from "./TabBarNav";

interface ShellLayoutProps {
  /** The rail (`Sidebar`), shown from 768px up. */
  sidebar: ReactNode;
  /** The phone header (`PhoneHeader`), shown below 768px. */
  header: ReactNode;
  /** A page is loading into `<main>`. */
  busy?: boolean;
  /** What `<main>` holds. */
  children: ReactNode;
  /** Mounted after the tab bar, outside `<main>`: dialogs and the tour. */
  overlays?: ReactNode;
}

/**
 * The shell's frame, shared by the signed-in shell and the sign-in check drawn in its place, so the
 * two cannot drift: the skip link, the rail, the phone header over the `<main>` that scrolls, and
 * the tab bar. Heights use dynamic viewport units, so nothing hides under a phone browser's
 * toolbars (SH-15); on phones `<main>` scrolls clear of the tab bar. `<main>` is positioned, so a
 * page's absolutely placed screen-reader text sits inside it and never makes the app itself scroll.
 */
export function ShellLayout({ sidebar, header, busy, children, overlays }: ShellLayoutProps) {
  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-dvh overflow-hidden bg-background">
        <SkipLink targetId={MAIN_CONTENT_ID} />
        {sidebar}
        <div className="flex min-w-0 flex-1 flex-col">
          {header}
          <main
            id={MAIN_CONTENT_ID}
            tabIndex={-1}
            aria-busy={busy}
            className="relative min-h-0 flex-1 overflow-auto focus-visible:outline-none max-tablet:pb-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom))]"
          >
            {children}
          </main>
        </div>
        <TabBarNav />
        {overlays}
      </div>
    </TooltipProvider>
  );
}
