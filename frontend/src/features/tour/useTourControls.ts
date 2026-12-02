import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { routes } from "@/app/routes";
import { stepDestination } from "./steps";
import { LAST_STEP } from "./tourLength";
import { finishTour, showStep, tourStore } from "./tourStore";

interface TourControls {
  /** The next card and its page; on the last card, "Get started": closes the tour on AI Chat (TO-15). */
  next: () => void;
  /** The previous card and its page (TO-04). */
  back: () => void;
  /** Skip, the close button and Escape: closes the tour where it is (TO-05, TO-07). */
  dismiss: () => void;
}

/**
 * The tour's buttons. The page behind the card changes only here, in the click that changes the
 * card, never in an effect that follows the step: so a reload resumes without moving the reader
 * (TO-09), a double click leaves card and page on the same step (TO-11), and browser Back is never
 * undone. Every tour navigation replaces the history entry, so after the tour Back does not walk
 * through the tour's pages (TO-10). Each handler reads the store at the time of the click, not
 * the render that drew the button, and Next and Back do nothing once the tour is closed: the card
 * stays on screen while it animates out, and a late click (the second of a double click on Get
 * started) must not move the page or the step.
 */
export function useTourControls(): TourControls {
  const navigate = useNavigate();
  return useMemo(() => {
    const moveTo = (step: number) => {
      showStep(step);
      const destination = stepDestination(step);
      if (destination !== null) navigate(destination, { replace: true });
    };
    return {
      next: () => {
        const { seen, step } = tourStore.getState();
        if (seen) return;
        if (step < LAST_STEP) {
          moveTo(step + 1);
          return;
        }
        finishTour();
        navigate(routes.chat(), { replace: true });
      },
      back: () => {
        const { seen, step } = tourStore.getState();
        if (!seen && step > 0) moveTo(step - 1);
      },
      dismiss: finishTour,
    };
  }, [navigate]);
}
