import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef, useState } from "react";
import { useSelectedTerm } from "@/api";
import { cn } from "@/lib/cn";
import { CatalogueSize } from "./CatalogueSize";
import { OVERLAY_FADE, scrimProps } from "./overlay";
import { COURSE_EXPLORER_STEP, tourStep } from "./steps";
import { TourCard } from "./TourCard";
import { useTourFacts } from "./tourFacts";
import { TOUR_STEP_COUNT } from "./tourLength";
import { tourStore } from "./tourStore";
import { useNavigationLayout } from "./useNavigationLayout";
import { useTourControls } from "./useTourControls";

/** The shell's `<main>`, where focus goes when the tour closes (AGENTS.md: pages render inside it). */
const PAGE_CONTENT_ID = "main-content";

/**
 * The tour as a modal dialog over the app (TO-13): focus moves into the card and stays there, the
 * page behind is hidden from assistive technology and takes no pointer or scroll, and Escape closes
 * it (TO-07). A click on the dimmed page does nothing (TO-07). On the desktop the card sits at the
 * bottom right; on a phone it is a sheet on the tab bar. The navigation stays undimmed, with an ink
 * ring round the card's destination (DESIGN-SPEC f). Closing changes nothing but `open`: the
 * card, its scrim and its ring stay as they were while they animate out (DESIGN-SPEC h).
 */
export function TourDialog({ open }: { open: boolean }) {
  const step = tourStore((state) => state.step);
  const [courseCount, setCourseCount] = useState<number | null>(null);
  const content = tourStep(step, useTourFacts(courseCount));
  const termCode = useSelectedTerm()?.code ?? null;
  const controls = useTourControls();
  const layout = useNavigationLayout(content.destination, open);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  // Steps moved since the card opened. The card's name is read as it opens; after that, each new
  // card is announced, until it closes (a late click on the closing card moves nothing).
  const [moves, setMoves] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setMoves(0);
  }
  const counted = (move: () => void) => () => {
    setMoves((count) => count + 1);
    move();
  };

  // Back is not on the first card: when going back removes the button that had focus, focus goes to Next.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (open && card !== null && !card.contains(document.activeElement)) nextRef.current?.focus();
  }, [open, step]);

  const bottom = layout.cardBottom;

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) controls.dismiss();
      }}
    >
      <DialogPrimitive.Portal>
        {/* Radix hands each child of the portal a ref, so these are elements, not components. */}
        <DialogPrimitive.Overlay data-tour-scrim="" {...scrimProps(layout.region)} />
        {layout.ring !== null && (
          <div
            aria-hidden="true"
            data-tour-ring=""
            data-state={open ? "open" : "closed"}
            className={cn(
              "pointer-events-none fixed z-50 border-2 border-ink transition-[top,left,width,height] duration-base ease-travel",
              OVERLAY_FADE,
            )}
            style={layout.ring}
          />
        )}
        <DialogPrimitive.Content
          ref={cardRef}
          aria-modal="true"
          className={cn(
            "fixed bottom-6 right-6 z-50 max-h-[calc(100dvh-3rem)] w-[400px] max-w-[calc(100vw-2rem)] overflow-y-auto",
            "border border-t-2 border-border border-t-ink bg-popover text-popover-foreground shadow-float outline-none",
            "max-tablet:inset-x-0 max-tablet:bottom-0 max-tablet:w-auto max-tablet:max-w-none",
            bottom === null && "max-tablet:pb-[env(safe-area-inset-bottom)]",
            "data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out",
            "motion-reduce:data-[state=open]:animate-fade-in-reduced motion-reduce:data-[state=closed]:animate-fade-out-reduced",
          )}
          style={bottom === null ? undefined : { bottom, maxHeight: `calc(100dvh - ${bottom + 16}px)` }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            nextRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById(PAGE_CONTENT_ID)?.focus({ preventScroll: true });
          }}
          // One stray click must not end the tour for good (TO-07): only its own buttons and Escape close it.
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <TourCard
            step={step}
            content={content}
            onNext={counted(controls.next)}
            onBack={counted(controls.back)}
            onDismiss={controls.dismiss}
            nextRef={nextRef}
          />
          <p aria-live="polite" aria-atomic="true" className="sr-only">
            {open && moves > 0 && `Step ${step + 1} of ${TOUR_STEP_COUNT}: ${content.title}`}
          </p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
      {/* Asked for one card early, so the number is there when the course explorer's card opens. */}
      {open && termCode !== null && step >= COURSE_EXPLORER_STEP - 1 && <CatalogueSize termCode={termCode} onSize={setCourseCount} />}
    </DialogPrimitive.Root>
  );
}
