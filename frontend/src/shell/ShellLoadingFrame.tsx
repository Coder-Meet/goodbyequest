import { Link } from "react-router-dom";
import { LoaderSlowNotice, RetryButton, SlowLoadSeconds } from "@/app/FullPageLoader";
import type { LoaderFrameProps } from "@/app/loaderFrame";
import { plainButton } from "@/app/plainButton";
import { routes } from "@/app/routes";
import { PhoneHeader } from "@/components/common/Rail";
import { LoadingLine } from "@/components/states/Stepper";
import { Skeleton } from "@/components/ui/skeleton";
import { brand } from "@/content/brand";
import { NavList } from "./NavList";
import { ShellLayout } from "./ShellLayout";
import { Sidebar } from "./Sidebar";
import { TermBlock } from "./TermSwitcher";
import { useRailIconsOnly } from "./useRailIconsOnly";
import { useSidebarCollapsed } from "./useSidebarCollapsed";

/** Bar widths for the still rows, so they read as text and not as a pattern (as `PageSkeleton`'s). */
const ROW_WIDTHS = ["w-[46%]", "w-[38%]", "w-[52%]", "w-[30%]", "w-[44%]", "w-[36%]"] as const;

/** The page waiting behind the sign-in check: still ruled rows of 10px bars under the 2px ink rule. */
function StillRows() {
  return (
    <div aria-hidden="true" className="border-t-2 border-t-ink bg-card">
      {ROW_WIDTHS.map((width) => (
        <div key={width} className="grid h-10 grid-cols-[64px_minmax(0,1fr)_32px] items-center gap-8 border-b border-border px-3">
          <Skeleton className="w-16" />
          <Skeleton className={width} />
          <Skeleton className="w-8" />
        </div>
      ))}
    </div>
  );
}

/**
 * The full-page loader inside /app (DESIGN-SPEC f, States: the boot loader and its 10-second
 * follow-up): the shell is drawn before the app knows who is signed in. The destinations and the
 * theme work; the counts, the term and the address wait, and the page is a still skeleton under
 * "Checking your sign-in…". There is no Sign out yet: nobody is signed in to sign out.
 */
export function ShellLoadingFrame({ slow, onRetry }: LoaderFrameProps) {
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const iconsOnly = useRailIconsOnly(collapsed);
  return (
    <ShellLayout
      sidebar={
        <Sidebar
          iconsOnly={iconsOnly}
          collapsed={collapsed}
          onToggle={() => setCollapsed(!collapsed)}
          term={<TermBlock gate={{ status: "loading" }} />}
          navigation={<NavList iconsOnly={iconsOnly} />}
          account="loading"
        />
      }
      header={<PhoneHeader title={brand.name} />}
    >
      <div aria-hidden="true" className="flex h-page-head items-center border-b border-border px-margin">
        <Skeleton className="h-4 w-[150px]" />
      </div>
      <div className="grid max-w-[1100px] gap-4 px-margin pb-16 pt-8">
        <LoadingLine className="min-h-8 text-body text-foreground">Checking your sign-in…</LoadingLine>
        {slow && (
          <LoaderSlowNotice
            actions={
              <>
                <RetryButton onRetry={onRetry} />
                <Link to={routes.landing()} className={plainButton.quiet}>
                  Back to home
                </Link>
              </>
            }
          >
            Still checking after <SlowLoadSeconds /> seconds. The sign-in service may be slow, or blocked by your network or a browser extension.
          </LoaderSlowNotice>
        )}
        <StillRows />
      </div>
    </ShellLayout>
  );
}
