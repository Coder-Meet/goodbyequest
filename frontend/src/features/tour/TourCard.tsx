import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { Ref } from "react";
import { ArrowRightIcon, RemoveIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { TourStep } from "./steps";
import { LAST_STEP, TOUR_STEP_COUNT } from "./tourLength";

interface TourCardProps {
  /** 0 to 5. */
  step: number;
  content: TourStep;
  onNext: () => void;
  onBack: () => void;
  onDismiss: () => void;
  /** The primary button, which takes focus when the card opens. */
  nextRef: Ref<HTMLButtonElement>;
}

/**
 * The card's contents (DESIGN-SPEC f, tour; `.tour` in the reference): "N of 6" with six slots and
 * the close button, the title in Bricolage, one paragraph, one fact row, then Skip tour, Back and
 * Next. The dialog element around it is TourDialog's.
 */
export function TourCard({ step, content, onNext, onBack, onDismiss, nextRef }: TourCardProps) {
  const last = step === LAST_STEP;
  return (
    <>
      <div className="flex items-center gap-2.5 pl-4 pr-2 pt-2.5">
        <TourProgress step={step} />
        <Button variant="ghost" size="icon" className="ml-auto" aria-label="Close the tour" onClick={onDismiss}>
          <RemoveIcon />
        </Button>
      </div>
      <div className="grid gap-2.5 px-4 pb-4 pt-1.5">
        <DialogPrimitive.Title className="text-balance font-display text-[1.75rem] font-title leading-[1.05] tracking-[-0.015em] max-tablet:text-[1.5rem]">
          {content.title}
        </DialogPrimitive.Title>
        <DialogPrimitive.Description className="text-[0.9375rem] leading-[1.4rem]">{content.body}</DialogPrimitive.Description>
        {content.fact !== null && (
          <p className="grid grid-cols-[76px_minmax(0,1fr)] items-baseline gap-3 border-t border-border pt-2.5 text-dense">
            <span className="type-label">{content.fact.label}</span>
            <span>{content.fact.text}</span>
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-border px-4 py-3">
        <Button variant="link" className="mr-auto" onClick={onDismiss}>
          Skip tour
        </Button>
        {step > 0 && (
          <Button variant="secondary" onClick={onBack}>
            Back
          </Button>
        )}
        <Button ref={nextRef} className="gap-3.5" onClick={onNext}>
          {last ? "Get started" : "Next"}
          <ArrowRightIcon />
        </Button>
      </div>
    </>
  );
}

/** "3 of 6" and six slots, the first three filled. The slots repeat the words, so only the words are read. */
function TourProgress({ step }: { step: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="font-mono text-ui tabular text-muted-foreground">
        <span className="sr-only">Step </span>
        {step + 1} of {TOUR_STEP_COUNT}
      </span>
      <span aria-hidden="true" className="inline-flex items-center gap-[3px]">
        {Array.from({ length: TOUR_STEP_COUNT }, (_, slot) => (
          <span
            key={slot}
            className={cn("inline-block h-3 w-[7px]", slot <= step ? "bg-current" : "shadow-[inset_0_0_0_1.5px_currentColor]")}
          />
        ))}
      </span>
    </span>
  );
}
