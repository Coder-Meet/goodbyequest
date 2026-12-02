import type { ReactNode } from "react";
import type { AuthUser } from "@/auth/types";
import type { SignOutControl } from "@/auth/useSignOut";
import { UserIcon } from "@/components/common/icons";
import { railItemClassName } from "@/components/common/Rail";
import { ThemePicker } from "@/components/common/ThemePicker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { AccountSummary } from "./AccountSummary";
import { SignOutButton } from "./SignOutButton";

/** The button's name, as the design gives it to the phone header's account button. */
const ACCOUNT_LABEL = "Account, term and sign out";

const sheetSectionClassName = "grid gap-1.5 border-b border-border px-4 py-3";

/** One block of the sheet, keyed like the rail's foot ("SIGNED IN", "THEME") and named by its key. */
function SheetSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className={sheetSectionClassName}>
      <span aria-hidden="true" className="type-label">
        {label}
      </span>
      {children}
    </section>
  );
}

interface AccountSheetProps {
  user: AuthUser;
  /** The term block's content (`TermBlock`). */
  term: ReactNode;
  signOut: SignOutControl;
  /**
   * Where its button sits. "header": the phone header's 44px account button, and the sheet comes up
   * from the bottom. "rail": an icon in the foot of a rail that shows icons only, where the term,
   * the theme and the address have made way, and the sheet comes in from the left, over the rail.
   */
  from: "header" | "rail";
}

/**
 * What the rail's foot holds on a wide screen, behind one button where there is no room for it: who
 * is signed in, the term and the way to switch it (SH-09), the theme, and Sign out (SH-08, SH-10).
 * Escape closes it and gives focus back to the button.
 */
export function AccountSheet({ user, term, signOut, from }: AccountSheetProps) {
  const trigger = (
    <SheetTrigger asChild>
      {from === "header" ? (
        <Button variant="ghost" size="icon" aria-label={ACCOUNT_LABEL}>
          <UserIcon />
        </Button>
      ) : (
        <button type="button" aria-label={ACCOUNT_LABEL} className={cn(railItemClassName, "justify-center px-0")}>
          <UserIcon />
        </button>
      )}
    </SheetTrigger>
  );
  return (
    <Sheet>
      {from === "header" ? (
        trigger
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent side="right">{ACCOUNT_LABEL}</TooltipContent>
        </Tooltip>
      )}
      {/* No description: the title and the blocks say what this is. */}
      <SheetContent side={from === "header" ? "bottom" : "left"} aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>Account</SheetTitle>
        </SheetHeader>
        <div className="overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          <SheetSection label="Signed in">
            <AccountSummary user={user} />
          </SheetSection>
          {/* The term block prints its own "TERM" key, read where it stands, so the block is not named again. */}
          <div className={sheetSectionClassName}>{term}</div>
          <SheetSection label="Theme">
            {/* The rail's written choice in the sheet over the rail; the one with ground swatches on a phone. */}
            <ThemePicker compact={from === "rail"} />
          </SheetSection>
          <SignOutButton signOut={signOut} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
