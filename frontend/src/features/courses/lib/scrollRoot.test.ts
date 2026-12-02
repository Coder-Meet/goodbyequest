import { describe, expect, it, vi } from "vitest";
import { installFakeViewport } from "../testing/visibility";
import { anchorDrift, anchorIn, createVisibilityWatcher, isWithinReach, scrollerOf, scrollRootOf } from "./scrollRoot";

/** A scrolling main with a list inside, as the shell lays out a page. */
function shellPage() {
  const main = document.createElement("main");
  main.style.overflowY = "auto";
  const list = document.createElement("section");
  const rows: [HTMLElement, HTMLElement, HTMLElement] = [document.createElement("article"), document.createElement("article"), document.createElement("article")];
  list.append(...rows);
  main.append(list);
  document.body.append(main);
  return { main, rows, remove: () => main.remove() };
}

describe("the scroller of the list", () => {
  it("is the nearest ancestor that scrolls by itself: the shell’s main", () => {
    const page = shellPage();
    expect(scrollRootOf(page.rows[0])).toBe(page.main);
    expect(scrollerOf(page.rows[0])).toBe(page.main);
    page.remove();
  });

  it("is the document when nothing scrolls by itself", () => {
    const loose = document.createElement("div");
    document.body.append(loose);
    expect(scrollRootOf(loose)).toBeNull();
    expect(scrollerOf(loose)).toBe(document.scrollingElement ?? document.documentElement);
    loose.remove();
  });
});

describe("watching rows come into view (CO-24, BUG-63)", () => {
  it("roots one observer on the scroller, with the look-ahead margin, for every row", () => {
    const viewport = installFakeViewport();
    const page = shellPage();
    const watcher = createVisibilityWatcher("0px 0px 200px 0px");
    const seen = page.rows.map(() => vi.fn<(visible: boolean) => void>());
    page.rows.forEach((row, index) => watcher.watch(row, seen[index] ?? vi.fn()));

    expect(viewport.observers()).toHaveLength(1);
    // `toBe`, not a subset match: an element has no own keys to compare, so `{ root: page.main }` would match any root.
    expect(viewport.observers()[0]?.root).toBe(page.main);
    expect(viewport.observers()[0]?.rootMargin).toBe("0px 0px 200px 0px");
    expect(viewport.watched()).toEqual(page.rows);

    viewport.show(page.rows[1]);
    expect(seen[1]).toHaveBeenLastCalledWith(true);
    expect(seen[0]).not.toHaveBeenCalled();
    viewport.hide(page.rows[1]);
    expect(seen[1]).toHaveBeenLastCalledWith(false);
    page.remove();
  });

  it("stops watching a row it is told to, and everything when disconnected", () => {
    const viewport = installFakeViewport();
    const page = shellPage();
    const watcher = createVisibilityWatcher("0px");
    const [first, second] = page.rows;
    const stop = watcher.watch(first, vi.fn());
    watcher.watch(second, vi.fn());
    stop();
    expect(viewport.watched()).toEqual([second]);
    watcher.disconnect();
    expect(viewport.watched()).toEqual([]);
    // A new watch after a disconnect starts a new observer.
    watcher.watch(first, vi.fn());
    expect(viewport.observers()).toHaveLength(2);
    page.remove();
  });

  it("counts nothing as in view where IntersectionObserver does not exist, so a long list never asks for every row’s sections", () => {
    expect(typeof IntersectionObserver).toBe("undefined");
    const onChange = vi.fn<(visible: boolean) => void>();
    const row = document.createElement("article");
    createVisibilityWatcher("0px").watch(row, onChange)();
    expect(onChange).not.toHaveBeenCalled();
  });
});

/** Gives an element a fixed place on screen. */
function placeAt(element: Element, top: number, height = 100) {
  element.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: top, width: 600, height });
}

describe("measuring on the spot", () => {
  it("says whether an element is within the look-ahead below the scroller’s view (CO-13)", () => {
    const page = shellPage();
    placeAt(page.main, 100, 600);
    const end = page.rows[2];
    placeAt(end, 1400);
    expect(isWithinReach(end, 800)).toBe(true);
    placeAt(end, 1501);
    expect(isWithinReach(end, 800)).toBe(false);
    page.remove();
  });

  it("finds the first row still showing at the top of the view, and how far it has drifted since", () => {
    const page = shellPage();
    page.rows.forEach((row, index) => {
      row.dataset.courseId = ["CS 341", "MATH 135", "ECON 101"][index];
    });
    placeAt(page.main, 50, 700);
    placeAt(page.rows[0], -300);
    placeAt(page.rows[1], -10);
    placeAt(page.rows[2], 90);
    const anchor = anchorIn(page.main, page.main);
    expect(anchor).toEqual({ courseId: "MATH 135", offset: -60 });
    placeAt(page.rows[1], 18);
    expect(anchorDrift(page.main, page.main, anchor ?? { courseId: "", offset: 0 })).toBe(28);
    expect(anchorDrift(page.main, page.main, { courseId: "CS 999", offset: 0 })).toBe(0);
    page.remove();
  });

  it("has no row to hold on to in an empty list", () => {
    const empty = document.createElement("div");
    expect(anchorIn(empty, document.documentElement)).toBeNull();
  });
});
