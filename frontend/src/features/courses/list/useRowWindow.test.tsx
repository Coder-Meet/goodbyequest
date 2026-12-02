import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactElement, StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetRowHeights, useRowWindow } from "./useRowWindow";

/**
 * jsdom lays nothing out, so these tests lay the list out by hand: a 500px scroller, rows 50px tall
 * until measured, and the scroll position moving the list's top. The explorer's own tests run with no
 * layout, where every row is drawn.
 */
const VIEW_HEIGHT = 500;
let scrollTop = 0;

/** A ResizeObserver the test reports sizes through. */
class FakeResizeObserver implements ResizeObserver {
  static current: FakeResizeObserver | null = null;
  readonly observed = new Set<Element>();
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.current = this;
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
  }
  /** Reports `target` at the given box height (and the list at `width`), if it is observed, as a real one does. */
  report(target: Element, height: number, width = 360) {
    if (!this.observed.has(target)) return;
    const size = { blockSize: height, inlineSize: width };
    const entry: ResizeObserverEntry = {
      target,
      borderBoxSize: [size],
      contentBoxSize: [size],
      devicePixelContentBoxSize: [size],
      contentRect: new DOMRect(0, 0, width, height),
    };
    act(() => this.callback([entry], this));
  }
}

function Harness({ count }: { count: number }) {
  const ids = useState(() => Array.from({ length: count }, (_, index) => `ROW ${index}`))[0];
  const rows = useRowWindow(ids, { estimate: 50, initialScrollTop: 0 });
  const parts: ReactElement[] = [];
  let drawnTo = 0;
  for (const run of rows.runs) {
    const gap = (rows.offsets[run.start] ?? 0) - drawnTo;
    if (gap > 0) parts.push(<div key={`gap-${run.start}`} data-gap={gap} />);
    for (let index = run.start; index <= run.end; index += 1) {
      parts.push(
        <article key={ids[index]} ref={rows.measureRef} data-course-id={ids[index]}>
          <button type="button">{ids[index]}</button>
        </article>,
      );
    }
    drawnTo = rows.offsets[run.end + 1] ?? drawnTo;
  }
  const rest = (rows.offsets[ids.length] ?? 0) - drawnTo;
  if (rest > 0) parts.push(<div key="gap-end" data-gap={rest} />);
  return (
    <div data-testid="scroller" style={{ overflowY: "auto" }}>
      <div data-testid="list" ref={rows.containerRef}>
        {parts}
      </div>
    </div>
  );
}

const drawnRows = () => screen.queryAllByRole("article").map((row) => row.getAttribute("data-course-id"));
const gaps = () => [...document.querySelectorAll("[data-gap]")].map((gap) => Number(gap.getAttribute("data-gap")));

function scrollTo(top: number) {
  scrollTop = top;
  fireEvent.scroll(screen.getByTestId("scroller"));
}

beforeEach(() => {
  scrollTop = 0;
  forgetRowHeights();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(VIEW_HEIGHT);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "scroller" ? VIEW_HEIGHT : 0;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.dataset.testid === "list" ? -scrollTop : 0, 360, 0);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  forgetRowHeights();
});

describe("useRowWindow (ruling 13k)", () => {
  it("draws only the rows near the view of a long list, with gaps as tall as the rest", () => {
    render(<Harness count={3000} />);
    // The view is 0 to 500; 800px of overscan and two rows more reach row 27.
    expect(drawnRows()).toHaveLength(28);
    expect(drawnRows()[0]).toBe("ROW 0");
    expect(gaps()).toEqual([(3000 - 28) * 50]);
  });

  it("moves with the scroll, keeping the list at its full height", () => {
    render(<Harness count={3000} />);
    scrollTo(100_000);
    // 100,000 is row 2,000: drawn from row 1,982 (800px and two rows above) to row 2,027.
    expect(drawnRows()[0]).toBe("ROW 1982");
    expect(drawnRows().at(-1)).toBe("ROW 2027");
    expect(gaps()).toEqual([1982 * 50, (3000 - 2028) * 50]);
  });

  it("ends on the last of two scrolls that come before React draws either", () => {
    render(<Harness count={3000} />);
    const scroller = screen.getByTestId("scroller");
    act(() => {
      scrollTop = 100_000;
      scroller.dispatchEvent(new Event("scroll"));
      scrollTop = 0;
      scroller.dispatchEvent(new Event("scroll"));
    });
    expect(drawnRows()[0]).toBe("ROW 0");
    expect(drawnRows()).toHaveLength(28);
  });

  it("keeps the row holding keyboard focus drawn when the list is scrolled away from it, until focus leaves", () => {
    render(<Harness count={3000} />);
    scrollTo(10_000);
    const focused = screen.getByRole("button", { name: "ROW 205" });
    act(() => focused.focus());
    scrollTo(0);
    expect(drawnRows()).toContain("ROW 205");
    expect(focused).toHaveFocus();
    // In page order: the window at the top, a gap, the focused row with two rows each side, and the rest.
    expect(drawnRows().slice(-5)).toEqual(["ROW 203", "ROW 204", "ROW 205", "ROW 206", "ROW 207"]);
    expect(gaps()).toEqual([(203 - 28) * 50, (3000 - 208) * 50]);
    act(() => focused.blur());
    expect(drawnRows()).not.toContain("ROW 205");
  });

  it("lays rows out at their measured heights, and remembers them for the next visit to the list", () => {
    const first = render(<Harness count={3000} />);
    const observer = FakeResizeObserver.current ?? fail();
    observer.report(screen.getByTestId("list"), 0);
    observer.report(document.querySelector('[data-course-id="ROW 0"]') ?? fail(), 230);
    // Row 0 is 230px, not 50: three fewer rows reach the overscan, and the gap after them is their 50px each.
    expect(drawnRows()).toHaveLength(25);
    expect(gaps()).toEqual([(3000 - 25) * 50]);
    first.unmount();

    // Back from a course: the same heights, so the same rows sit at the same places.
    render(<Harness count={3000} />);
    expect(drawnRows()).toHaveLength(25);
  });

  it("still measures the rows after a remount, as StrictMode does in development", () => {
    render(
      <StrictMode>
        <Harness count={3000} />
      </StrictMode>,
    );
    const observer = FakeResizeObserver.current ?? fail();
    observer.report(screen.getByTestId("list"), 0);
    observer.report(document.querySelector('[data-course-id="ROW 0"]') ?? fail(), 230);
    expect(drawnRows()).toHaveLength(25);
  });

  it("starts the heights again when the list changes width", () => {
    render(<Harness count={3000} />);
    const observer = FakeResizeObserver.current ?? fail();
    observer.report(screen.getByTestId("list"), 0, 360);
    observer.report(document.querySelector('[data-course-id="ROW 0"]') ?? fail(), 230, 360);
    expect(drawnRows()).toHaveLength(25);
    observer.report(screen.getByTestId("list"), 0, 768);
    expect(drawnRows()).toHaveLength(28);
  });

  it("draws every row where nothing is laid out", () => {
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(0);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
    render(<Harness count={300} />);
    expect(drawnRows()).toHaveLength(300);
    expect(gaps()).toEqual([]);
  });
});

function fail(): never {
  throw new Error("The element is not on the page.");
}
