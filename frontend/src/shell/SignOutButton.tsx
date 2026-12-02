import type { SignOutControl } from "@/auth/useSignOut";
import { SignoutIcon } from "@/components/common/icons";
import { railItemClassName } from "@/components/common/Rail";
import { Stepper } from "@/components/states/Stepper";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";

interface SignOutButtonProps {
  signOut: SignOutControl;
  /** Icon only, with the label as its name and as a tooltip. */
  iconsOnly?: boolean;
}

/**
 * Sign out, drawn as the rail's quiet 44px item (DESIGN-SPEC e). While signing out it says so,
 * shows the stepper and cannot be pressed again (SH-10, SH-11).
 */
export function SignOutButton({ signOut: { signOut, isPending }, iconsOnly = false }: SignOutButtonProps) {
  const label = isPending ? "Signing out…" : "Sign out";
  const button = (
    <button
      type="button"
      disabled={isPending}
      aria-label={iconsOnly ? label : undefined}
      onClick={signOut}
      className={cn(
        railItemClassName,
        "h-11 disabled:cursor-progress",
        // The rail item centres itself between 768 and 1199px, for the rail; with its label (in the
        // account sheet over that rail) it keeps the item's own left edge.
        iconsOnly ? "justify-center px-0" : "tablet:max-xl:justify-start tablet:max-xl:px-4",
      )}
    >
      {isPending ? <Stepper /> : <SignoutIcon />}
      {!iconsOnly && label}
    </button>
  );

  if (!iconsOnly) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
