import type { ReactNode } from "react";
import type { AuthUser } from "@/auth/types";
import type { SignOutControl } from "@/auth/useSignOut";
import { Rail, RailFoot, RailFootSection, RailTerm } from "@/components/common/Rail";
import { ThemePicker } from "@/components/common/ThemePicker";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { AccountSheet } from "./AccountSheet";
import { AccountSummary, HiddenAccountSummary } from "./AccountSummary";
import { RailHead } from "./RailHead";
import { SignOutButton } from "./SignOutButton";

interface SidebarProps {
  /** From `useRailIconsOnly`: collapsed by the student, or a width that leaves room for icons only. */
  iconsOnly: boolean;
  collapsed: boolean;
  onToggle: () => void;
  /** The term block's content (`TermBlock`). */
  term: ReactNode;
  /** The five destinations (`NavList`, with counts once they load). */
  navigation: ReactNode;
  /** Who is signed in, or "loading" while the session is still being checked. */
  account: AuthUser | "loading";
  /** Absent while the session is being checked: there is nothing to sign out of yet. */
  signOut?: SignOutControl;
}

/**
 * The navigation rail from 768px up (DESIGN-SPEC e): the brand row, the term block, the five
 * destinations with their counts, and at the foot the theme choice, who is signed in and Sign out.
 * 240px wide; 56px and icons only when collapsed (SH-06, SH-07) or below 1200px, where the term,
 * theme and address make way for an account button that opens them in a sheet over the rail (SH-09). A
 * labelled landmark, so screen reader users can jump to it.
 */
export function Sidebar({ iconsOnly, collapsed, onToggle, term, navigation, account, signOut }: SidebarProps) {
  return (
    <Rail label="Sidebar" className={cn(collapsed && "xl:w-rail-collapsed")}>
      <RailHead iconsOnly={iconsOnly} collapsed={collapsed} onToggle={onToggle} />
      {!iconsOnly && <RailTerm>{term}</RailTerm>}
      {navigation}
      <RailFoot>
        {iconsOnly ? (
          account !== "loading" &&
          signOut !== undefined && (
            <>
              <HiddenAccountSummary user={account} />
              <AccountSheet from="rail" user={account} term={term} signOut={signOut} />
            </>
          )
        ) : (
          <>
            <RailFootSection label="Theme">
              {/* The prototype's rail switch: three words at their own width in a full-width box. */}
              <ThemePicker compact className="[&>*]:flex-none" />
            </RailFootSection>
            <RailFootSection label="Signed in">
              {account === "loading" ? <Skeleton className="my-1 w-36" /> : <AccountSummary user={account} />}
            </RailFootSection>
          </>
        )}
        {signOut !== undefined && <SignOutButton signOut={signOut} iconsOnly={iconsOnly} />}
      </RailFoot>
    </Rail>
  );
}
