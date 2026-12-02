import { forwardRef } from "react";
import { Link } from "react-router-dom";
import { BellIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { routes } from "@/app/routes";
import { cn } from "@/lib/cn";
import { alertLine, type WatchState } from "../lib/watch";
import { useFocusAfterAction } from "../section/useFocusAfterAction";

export interface WatchButtonProps {
  state: WatchState;
  /** "CS 479 LEC 001", for the accessible names. */
  sectionName: string;
  pending: boolean;
  onWatch: () => void;
  /** The row note that says why Watch is off (all slots used). */
  describedBy?: string;
  className?: string;
}

/**
 * The watch action of a section row (CO-33 to CO-35, DESIGN-SPEC m.3): "Watch" (bell and word) on a
 * full section, off with its reason while every slot of the term is used; "Watching" with the
 * alert's state, a link to the watchlist, once the section is on it; nothing on a section with room.
 */
export function WatchButton({ state, sectionName, pending, onWatch, describedBy, className }: WatchButtonProps) {
  // The button is swapped for "Watching" (or disabled while it works), so the keyboard's place moves with it.
  const focus = useFocusAfterAction<HTMLElement>(pending);
  switch (state.kind) {
    case "none":
      return null;
    case "watching":
      return <WatchingLink ref={focus.ref} sectionName={sectionName} alert={alertLine(state.item)} className={className} />;
    case "canWatch":
      return (
        <Button
          ref={focus.ref}
          variant="secondary"
          size="sm"
          pending={pending}
          disabled={state.slotsFull}
          aria-label={pending ? `Adding ${sectionName} to your watchlist` : `Watch ${sectionName}`}
          aria-describedby={state.slotsFull ? describedBy : undefined}
          onClick={() => {
            focus.arm();
            onWatch();
          }}
          className={cn("min-w-[86px]", className)}
        >
          {pending ? "Adding…" : (
            <>
              <BellIcon />
              Watch
            </>
          )}
        </Button>
      );
  }
}

/**
 * "Watching" over the alert's state, a link to the watchlist. Its name is built from what it shows,
 * then says which section and where it goes: "Watching Alert on. BET 210 LEC 081 is on your
 * watchlist. Open watchlist" (the visible words come first, WCAG 2.5.3).
 */
const WatchingLink = forwardRef<HTMLAnchorElement, { sectionName: string; alert: string | null; className?: string }>(
  ({ sectionName, alert, className }, ref) => (
    <Link
      ref={ref}
      to={routes.watchlist()}
      className={cn("group/wst inline-grid content-center justify-items-end whitespace-nowrap text-right text-foreground max-tablet:min-h-11", className)}
    >
      <span
        className={cn(
          "text-dense font-medium leading-4 underline decoration-1 underline-offset-[3px] [text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)]",
          "transition-colors duration-fast group-hover/wst:text-link group-hover/wst:[text-decoration-color:currentColor]",
        )}
      >
        Watching
      </span>
      {alert !== null && (
        <>
          {" "}
          <span className="text-small leading-[15px] text-muted-foreground">{alert}</span>
        </>
      )}
      <span className="sr-only">{`. ${sectionName} is on your watchlist. Open watchlist`}</span>
    </Link>
  ),
);
WatchingLink.displayName = "WatchingLink";
