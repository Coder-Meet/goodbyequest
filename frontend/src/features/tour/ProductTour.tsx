import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
// Not the "@/api" index: this module is in the shell's chunk, and the index would bring every schema into it.
import { useTerms } from "@/api/hooks/terms";
import { useSession } from "@/auth/AuthContext";
import { getStoreUser } from "@/stores/createUserStore";
import { lendNavigation } from "./replay";
import { tourStore } from "./tourStore";

// Most visits never show the tour, so the card's code loads only when it opens.
const TourDialog = lazy(() => import("./TourDialog").then((module) => ({ default: module.TourDialog })));

/**
 * Whether the tour is on screen: the signed-in account has not finished or dismissed it (TO-01),
 * and the stores hold that account's state, so a sign-out (which puts the stores back to a new
 * account's state) cannot flash the tour open on the way out. It waits until the terms the shell
 * asks for anyway have loaded, so the cards name the term from the start, and so that while they
 * fail the term gate's error and its Retry are not hidden under a card that a student could only
 * get past by closing the tour for good.
 */
function useTourOpen(): boolean {
  const { user } = useSession();
  // The whole state, not only `seen`: loading another account's state replaces the object even when
  // `seen` is the same, and the owner check below has to run again then.
  const { seen } = tourStore((state) => state);
  // Loaded once is enough: a later refetch that fails keeps the terms, and must not close the tour.
  const termsLoaded = useTerms().data !== undefined;
  return !seen && termsLoaded && user !== null && getStoreUser() === user.id;
}

/**
 * The product tour over every /app page, mounted once by the shell. Once opened, the card stays
 * mounted so that it can animate out when it closes.
 */
export function ProductTour() {
  const navigate = useNavigate();
  useEffect(() => lendNavigation((to) => navigate(to)), [navigate]);

  const open = useTourOpen();
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);

  if (!opened) return null;
  return (
    <Suspense fallback={null}>
      <TourDialog open={open} />
    </Suspense>
  );
}
