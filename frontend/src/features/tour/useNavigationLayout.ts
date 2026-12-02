import { useLayoutEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { type NavigationElements, type NavigationLayout, NO_NAVIGATION, readNavigation, sameLayout } from "./navigationLayout";
import { tourDestinations } from "./steps";

/**
 * Where the navigation and the card's destination are on screen, kept up to date while `active`.
 * Once inactive it keeps the last reading, so a closing card keeps its place, its scrim and its ring
 * until it has animated out. When it becomes active again, the layout effect reads the page before
 * the browser paints, so an old reading is never drawn.
 *
 * What can move the ring's link, and what notices it: a page change redraws the navigation (the
 * location is a dependency, so the layout effect reads it after that commit); a new width swaps the
 * rail for the tab bar or collapses it to icons (window resize); the chat list under AI Chat or a
 * term name arriving shifts the items below (a mutation inside the region); a link or its list
 * changing size (resize observers); a rail that scrolls (scroll, captured). Readings are coalesced
 * to one per frame, and nothing is set when nothing moved.
 */
export function useNavigationLayout(destination: string | null, active: boolean): NavigationLayout {
  const [layout, setLayout] = useState<NavigationLayout>(NO_NAVIGATION);
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    if (!active) return;
    let frame = 0;
    let watched: NavigationElements = { region: null, list: null, link: null };
    const read = () => {
      frame = 0;
      const next = readNavigation(destination, tourDestinations, window.innerHeight);
      setLayout((current) => (sameLayout(current, next.layout) ? current : next.layout));
      watch(next.elements);
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(read);
    };
    const resizes = new ResizeObserver(schedule);
    const mutations = new MutationObserver(schedule);
    function watch(elements: NavigationElements) {
      if (elements.region === watched.region && elements.list === watched.list && elements.link === watched.link) return;
      watched = elements;
      resizes.disconnect();
      mutations.disconnect();
      for (const element of [elements.region, elements.list, elements.link]) if (element !== null) resizes.observe(element);
      if (elements.region !== null) mutations.observe(elements.region, { childList: true, subtree: true, characterData: true });
    }

    // At once, so the first frame of a card already has its ring in place.
    read();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(frame);
      resizes.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [destination, active, pathname]);

  return layout;
}
