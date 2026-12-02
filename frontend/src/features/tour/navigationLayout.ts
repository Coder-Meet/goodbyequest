/**
 * Where the shell's navigation is drawn, read from the page itself rather than from the shell's
 * code, so the tour follows whatever the shell draws at the current width: the rail (240px, or 56px
 * icons only), the phone tab bar, or nothing while the phone menu is closed.
 */

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface NavigationRegion {
  /** A rail down the side, or a bar along the bottom. */
  placement: "side" | "bottom";
  box: Box;
}

export interface NavigationLayout {
  /** The rail or the tab bar. The scrim leaves it undimmed, so the ring on it shows. */
  region: NavigationRegion | null;
  /** The ink ring round the link of the card's destination. */
  ring: Box | null;
  /** On a phone, how far above the bottom of the screen the card sits: on top of the tab bar. */
  cardBottom: number | null;
}

export const NO_NAVIGATION: NavigationLayout = { region: null, ring: null, cardBottom: null };

/** The elements a layout was read from; when any of them changes size the layout is read again. */
export interface NavigationElements {
  region: Element | null;
  list: Element | null;
  link: Element | null;
}

function boxOf(element: Element): Box {
  const { top, left, width, height } = element.getBoundingClientRect();
  return { top, left, width, height };
}

/** A link of the shell's navigation that is drawn now: outside the page's `main`, and not hidden at this width. */
function isShellLink(link: HTMLAnchorElement): boolean {
  if (link.closest("main") !== null) return false;
  const { width, height } = link.getBoundingClientRect();
  return width > 0 && height > 0;
}

/**
 * The first drawn navigation link to `path`. Document order puts a destination's own link before
 * anything nested under it (the chat list under AI Chat may also link to /app/chat).
 */
function shellLinkTo(path: string): HTMLAnchorElement | null {
  for (const link of document.querySelectorAll<HTMLAnchorElement>("nav a[href]")) {
    if (link.getAttribute("href") === path && isShellLink(link)) return link;
  }
  return null;
}

/** A rail is taller than it is wide; a tab bar is wider than it is tall. */
export function placementOf(box: Box): NavigationRegion["placement"] {
  return box.width > box.height ? "bottom" : "side";
}

/** An icons-only rail item is about as wide as the 56px rail. */
const ICONS_ONLY_WIDTH = 64;

/**
 * The ring sits inside the link (DESIGN-SPEC f, tour; `.tour-ring`): 2px in from top and bottom
 * and 6px from the sides on the rail, 4px from the sides when the rail shows icons only, and 4px
 * and 6px on the tab bar.
 */
export function ringBox(link: Box, placement: NavigationRegion["placement"]): Box {
  const [inY, inX] = placement === "bottom" ? [4, 6] : link.width <= ICONS_ONLY_WIDTH ? [2, 4] : [2, 6];
  return {
    top: link.top + inY,
    left: link.left + inX,
    width: Math.max(0, link.width - 2 * inX),
    height: Math.max(0, link.height - 2 * inY),
  };
}

/** With a tab bar the card sits on it; beside a rail it keeps its own place (null). */
export function cardBottomOffset(region: NavigationRegion | null, viewportHeight: number): number | null {
  return region?.placement === "bottom" ? Math.max(0, viewportHeight - region.box.top) : null;
}

/**
 * Reads the navigation as drawn now. `anyDestination` finds the region when the card has no
 * destination of its own (the first card): the rail is left undimmed then too, with no ring.
 */
export function readNavigation(
  destination: string | null,
  anyDestination: readonly string[],
  viewportHeight: number,
): { layout: NavigationLayout; elements: NavigationElements } {
  const link = destination === null ? null : shellLinkTo(destination);
  const landmarkLink = link ?? anyDestination.map(shellLinkTo).find((found) => found !== null) ?? null;
  const region = landmarkLink === null ? null : (landmarkLink.closest("aside") ?? landmarkLink.closest("nav"));
  if (region === null) {
    return { layout: NO_NAVIGATION, elements: { region: null, list: null, link: null } };
  }
  const regionBox = boxOf(region);
  const placement = placementOf(regionBox);
  const navigation: NavigationRegion = { placement, box: regionBox };
  return {
    layout: {
      region: navigation,
      ring: link === null ? null : ringBox(boxOf(link), placement),
      cardBottom: cardBottomOffset(navigation, viewportHeight),
    },
    elements: { region, list: link?.closest("nav") ?? null, link },
  };
}

const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (a !== null && b !== null && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

export function sameLayout(a: NavigationLayout, b: NavigationLayout): boolean {
  return (
    a.region?.placement === b.region?.placement &&
    sameBox(a.region?.box ?? null, b.region?.box ?? null) &&
    sameBox(a.ring, b.ring) &&
    a.cardBottom === b.cardBottom
  );
}
