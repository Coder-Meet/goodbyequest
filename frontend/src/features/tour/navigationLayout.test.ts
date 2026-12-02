import { afterEach, describe, expect, it, vi } from "vitest";
import { type Box, cardBottomOffset, NO_NAVIGATION, placementOf, readNavigation, ringBox, sameLayout } from "./navigationLayout";
import { tourDestinations } from "./steps";
import { drawAt } from "./testing";

const RAIL_LINK: Box = { top: 160, left: 0, width: 240, height: 40 };

describe("the ring (DESIGN-SPEC f, tour)", () => {
  it("sits 2px in from the top and bottom of a rail item and 6px from its sides", () => {
    expect(ringBox(RAIL_LINK, "side")).toEqual({ top: 162, left: 6, width: 228, height: 36 });
  });

  it("keeps 4px from the sides of an icons-only rail item", () => {
    expect(ringBox({ top: 100, left: 0, width: 56, height: 40 }, "side")).toEqual({ top: 102, left: 4, width: 48, height: 36 });
  });

  it("sits 4px in from the top and bottom of a tab and 6px from its sides", () => {
    expect(ringBox({ top: 720, left: 144, width: 72, height: 60 }, "bottom")).toEqual({ top: 724, left: 150, width: 60, height: 52 });
  });

  it("never gets a negative size from a link narrower than its insets", () => {
    expect(ringBox({ top: 0, left: 0, width: 4, height: 2 }, "bottom")).toMatchObject({ width: 0, height: 0 });
  });
});

describe("where the navigation sits", () => {
  it("is a rail when taller than wide, a tab bar when wider than tall", () => {
    expect(placementOf({ top: 0, left: 0, width: 240, height: 900 })).toBe("side");
    expect(placementOf({ top: 0, left: 0, width: 56, height: 900 })).toBe("side");
    expect(placementOf({ top: 720, left: 0, width: 360, height: 60 })).toBe("bottom");
  });

  it("puts the card on top of a tab bar, and leaves it in its own place beside a rail", () => {
    expect(cardBottomOffset({ placement: "bottom", box: { top: 720, left: 0, width: 360, height: 60 } }, 780)).toBe(60);
    expect(cardBottomOffset({ placement: "side", box: { top: 0, left: 0, width: 240, height: 900 } }, 900)).toBeNull();
    expect(cardBottomOffset(null, 780)).toBeNull();
  });

  it("compares layouts by value", () => {
    const layout = readNavigation(null, tourDestinations, 900).layout;
    expect(sameLayout(layout, NO_NAVIGATION)).toBe(true);
    const rail = { region: { placement: "side" as const, box: { top: 0, left: 0, width: 240, height: 900 } }, ring: null, cardBottom: null };
    expect(sameLayout(rail, { ...rail, region: { placement: "side", box: { ...rail.region.box } } })).toBe(true);
    expect(sameLayout(rail, { ...rail, region: { placement: "side", box: { ...rail.region.box, width: 56 } } })).toBe(false);
    expect(sameLayout(rail, { ...rail, ring: RAIL_LINK })).toBe(false);
    expect(sameLayout(rail, NO_NAVIGATION)).toBe(false);
  });
});

describe("reading the page", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  const NOT_DRAWN: Box = { top: 0, left: 0, width: 0, height: 0 };

  /** The rail with a chat list under AI Chat, a page that links to Schedule itself, and the tab bar. */
  function page(): (id: string) => HTMLElement {
    document.body.innerHTML = `
      <aside id="rail"><nav id="rail-nav">
        <a id="rail-chat" href="/app/chat">AI Chat</a>
        <ul><li><a id="new-chat" href="/app/chat">New chat</a></li></ul>
        <a id="rail-schedule" href="/app/schedule">Schedule</a>
      </nav></aside>
      <main><nav><a id="page-schedule" href="/app/schedule">Open Plan A</a></nav></main>
      <nav id="tabbar"><a id="tab-chat" href="/app/chat">Chat</a><a id="tab-schedule" href="/app/schedule">Schedule</a></nav>`;
    return (id) => {
      const element = document.getElementById(id);
      if (element === null) throw new Error(`No #${id} on the test page.`);
      return element;
    };
  }

  it("rings the rail’s link, not a link to the same page inside the page, and not the hidden tab bar", () => {
    const el = page();
    drawAt(el("rail"), { top: 0, left: 0, width: 240, height: 900 });
    drawAt(el("rail-schedule"), { top: 200, left: 0, width: 240, height: 40 });
    drawAt(el("page-schedule"), { top: 300, left: 400, width: 100, height: 20 });

    const { layout, elements } = readNavigation("/app/schedule", tourDestinations, 900);
    expect(layout).toEqual({
      region: { placement: "side", box: { top: 0, left: 0, width: 240, height: 900 } },
      ring: { top: 202, left: 6, width: 228, height: 36 },
      cardBottom: null,
    });
    expect(elements).toEqual({ region: el("rail"), list: el("rail-nav"), link: el("rail-schedule") });
  });

  it("rings a destination’s own link before a link nested under it", () => {
    const el = page();
    drawAt(el("rail"), { top: 0, left: 0, width: 240, height: 900 });
    drawAt(el("rail-chat"), { top: 160, left: 0, width: 240, height: 40 });
    drawAt(el("new-chat"), { top: 200, left: 46, width: 194, height: 32 });
    expect(readNavigation("/app/chat", tourDestinations, 900).elements.link).toBe(el("rail-chat"));
  });

  it("follows the tab bar on a phone, where the rail is not drawn, past a link to the same page inside the page", () => {
    const el = page();
    drawAt(el("rail-schedule"), NOT_DRAWN);
    // The page comes before the tab bar in the document.
    drawAt(el("page-schedule"), { top: 300, left: 16, width: 120, height: 20 });
    drawAt(el("tabbar"), { top: 720, left: 0, width: 360, height: 60 });
    drawAt(el("tab-chat"), { top: 720, left: 0, width: 72, height: 60 });
    drawAt(el("tab-schedule"), { top: 720, left: 72, width: 72, height: 60 });
    expect(readNavigation("/app/schedule", tourDestinations, 780).layout).toEqual({
      region: { placement: "bottom", box: { top: 720, left: 0, width: 360, height: 60 } },
      ring: { top: 724, left: 78, width: 60, height: 52 },
      cardBottom: 60,
    });
  });

  it("leaves the navigation undimmed without a ring on a card with no destination", () => {
    const el = page();
    drawAt(el("rail"), { top: 0, left: 0, width: 240, height: 900 });
    drawAt(el("rail-chat"), { top: 160, left: 0, width: 240, height: 40 });
    const { layout, elements } = readNavigation(null, tourDestinations, 900);
    expect(layout.region?.box.width).toBe(240);
    expect(layout.ring).toBeNull();
    expect(elements.link).toBeNull();
  });

  it("finds nothing while no navigation is drawn (a phone menu that is closed)", () => {
    page();
    expect(readNavigation("/app/schedule", tourDestinations, 780)).toEqual({
      layout: NO_NAVIGATION,
      elements: { region: null, list: null, link: null },
    });
  });
});
