import { Outlet, useNavigation } from "react-router-dom";
import { type InShellScreens, InShellScreensContext } from "@/app/inShellScreens";
import { LoaderFrameContext } from "@/app/loaderFrame";
import { SilentBoundary } from "@/app/SilentBoundary";
import { useSession } from "@/auth/AuthContext";
import { SessionExpiredDialog } from "@/auth/SessionExpiredDialog";
import { useSignOut } from "@/auth/useSignOut";
import { PhoneHeader } from "@/components/common/Rail";
import { OfflineBanner } from "@/components/states/OfflineBanner";
import { SchedulePlanPreferences } from "@/features/schedule";
import { ProductTour } from "@/features/tour";
import { AccountSheet } from "./AccountSheet";
import { useMarkAppShellMounted } from "./appShellPresence";
import { CountedNavList } from "./CountedNavList";
import { ShellNotFound, ShellRouteError } from "./InShellScreens";
import { OfflineStripClaimContext, useOfflineStripClaims } from "./offlineStripClaim";
import { PageLoadingStatus } from "./PageLoadingStatus";
import { RailChatHistorySlotContext, useRailChatHistorySlot } from "./RailChatHistory";
import { ShellLayout } from "./ShellLayout";
import { Sidebar } from "./Sidebar";
import { TermGate } from "./TermGate";
import { TermBlock } from "./TermSwitcher";
import { usePageName } from "./usePageName";
import { useRailIconsOnly } from "./useRailIconsOnly";
import { useSidebarCollapsed } from "./useSidebarCollapsed";
import { useTermGate } from "./useTermGate";

/** The 404 and the error panel the router shows inside the shell, drawn here (see inShellScreens.ts). */
const inShellScreens: InShellScreens = { NotFound: ShellNotFound, RouteError: ShellRouteError };

/**
 * The frame around every /app page (DESIGN-SPEC d.3, e): the rail from 768px up; below it a 52px
 * header with the page's name, the term and the account button, and a 60px tab bar. The page sits
 * inside the term gate in the `<main>` that scrolls (`ShellLayout`). It also holds the
 * session-expired dialog (G-09), which needs a signed-in user and the router, and the tour.
 *
 * Offline, a page draws the strip under its own head (`PageOfflineStrip`); for a screen that does
 * not, the shell draws one at the top of the page area (G-26), and the app-wide one steps aside.
 */
export function AppShell() {
  const { user } = useSession();
  // One sign-out for every control, so two of them can never start two sign-outs.
  const signOut = useSignOut();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const iconsOnly = useRailIconsOnly(collapsed);
  const gate = useTermGate();
  const pageLoading = useNavigation().state === "loading";
  const pageName = usePageName();
  const offlineStrips = useOfflineStripClaims();
  const chatHistory = useRailChatHistorySlot();
  useMarkAppShellMounted();
  const term = <TermBlock gate={gate} />;

  return (
    // The loader's shell frame is for the sign-in check around the shell, never for what is inside it.
    <LoaderFrameContext.Provider value={null}>
      <InShellScreensContext.Provider value={inShellScreens}>
        <ShellLayout
          sidebar={
            <Sidebar
              iconsOnly={iconsOnly}
              collapsed={collapsed}
              onToggle={() => setCollapsed(!collapsed)}
              term={term}
              navigation={
                <CountedNavList
                  termCode={gate.status === "ready" ? gate.term.code : null}
                  iconsOnly={iconsOnly}
                  chatHistorySlotRef={chatHistory.slotRef}
                />
              }
              account={user ?? "loading"}
              signOut={signOut}
            />
          }
          header={
            <PhoneHeader
              title={pageName}
              term={gate.status === "ready" ? gate.term.label : undefined}
              account={user === null ? undefined : <AccountSheet from="header" user={user} term={term} signOut={signOut} />}
            />
          }
          busy={pageLoading}
          overlays={
            <>
              {/* The tour is an extra: if it breaks (a bad stored step), it disappears and the app stays. */}
              <SilentBoundary name="Product tour">
                <ProductTour />
              </SilentBoundary>
              <SessionExpiredDialog />
            </>
          }
        >
          <PageLoadingStatus loading={pageLoading} />
          {!offlineStrips.claimed && <OfflineBanner />}
          <OfflineStripClaimContext.Provider value={offlineStrips.claim}>
            <RailChatHistorySlotContext.Provider value={chatHistory.slot}>
              <TermGate gate={gate}>
                {/* The schedule a student last opened, and its colours, for every page that shows
                    sections against a plan (Courses, a course page), as the Schedule page does. */}
                <SchedulePlanPreferences>
                  <Outlet />
                </SchedulePlanPreferences>
              </TermGate>
            </RailChatHistorySlotContext.Provider>
          </OfflineStripClaimContext.Provider>
        </ShellLayout>
      </InShellScreensContext.Provider>
    </LoaderFrameContext.Provider>
  );
}
