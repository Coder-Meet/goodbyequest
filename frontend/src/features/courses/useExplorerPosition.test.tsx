import { act, fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { routerFutureFlags } from "@/app/router";
import { forgetExplorerPlaces } from "./lib/explorerMemory";
import { type ExplorerPosition, useExplorerPosition } from "./useExplorerPosition";

/** Whether the explorer's results are on screen, as the test says. */
let ready = true;
const readyListeners = new Set<() => void>();
function setReady(value: boolean) {
  ready = value;
  for (const listener of readyListeners) listener();
}
const subscribe = (listener: () => void) => {
  readyListeners.add(listener);
  return () => readyListeners.delete(listener);
};

let position: ExplorerPosition | null = null;

/** Two 500px course rows, the second pushed down by however much the first has grown since. */
let firstRowGrowth = 0;
function placeRow(element: HTMLElement | null, index: number) {
  if (element === null) return;
  element.getBoundingClientRect = () => {
    const top = index * 500 + (index > 0 ? firstRowGrowth : 0) - scrollTop;
    return DOMRect.fromRect({ x: 0, y: top, width: 800, height: 500 });
  };
}

function Explorer() {
  const isReady = useSyncExternalStore(subscribe, () => ready);
  position = useExplorerPosition(isReady);
  return (
    <div ref={position.rootRef}>
      <article data-course-id="CS 341" ref={(element) => placeRow(element, 0)} />
      <article data-course-id="MATH 135" ref={(element) => placeRow(element, 1)} />
    </div>
  );
}

/** The shell's scroller, outside the router like the shell's main, with a scrollTop jsdom would pin at 0. */
let scrollTop = 0;
function createScroller(): HTMLElement {
  const scroller = document.createElement("div");
  scroller.dataset.testid = "scroller";
  scroller.style.overflowY = "auto";
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  document.body.append(scroller);
  return scroller;
}

function mount() {
  const router = createMemoryRouter(
    [
      { path: "/app/courses", element: <Explorer /> },
      { path: "/app/courses/:courseId", element: <p>Course page</p> },
    ],
    { initialEntries: ["/app/courses"], future: routerFutureFlags },
  );
  render(<RouterProvider router={router} future={{ v7_startTransition: true }} />, { container: createScroller() });
  return router;
}

/** The student scrolls the list to `top`. */
function scrollTo(top: number) {
  scrollTop = top;
  fireEvent.scroll(screen.getByTestId("scroller"));
}

function current(): ExplorerPosition {
  if (position === null) throw new Error("The explorer has not rendered.");
  return position;
}

beforeEach(() => {
  firstRowGrowth = 0;
  forgetExplorerPlaces();
  setReady(true);
  scrollTop = 0;
  position = null;
});

describe("the explorer’s place (CO-19)", () => {
  it("starts a new visit at the top, whatever the scroller held for the page before", () => {
    scrollTop = 2400;
    mount();
    expect(scrollTop).toBe(0);
  });

  it("puts the scroll and the open courses back on returning from a course, once the results are back on screen", async () => {
    const router = mount();
    act(() => current().setExpanded("CS 341", true));
    act(() => current().setExpanded("MATH 135", true));
    act(() => current().setExpanded("MATH 135", false));
    scrollTo(1840);
    await act(() => router.navigate("/app/courses/CS%20341"));
    expect(screen.getByText("Course page")).toBeInTheDocument();

    scrollTop = 0;
    setReady(false);
    await act(() => router.navigate(-1));
    expect(current().expanded).toEqual(new Set(["CS 341"]));
    // The list it was measured against is not back yet, so nothing moves.
    expect(scrollTop).toBe(0);
    act(() => setReady(true));
    expect(scrollTop).toBe(1840);
  });

  it("keeps the row that was at the top of the view where it was, when a row above it has changed height", async () => {
    const router = mount();
    // MATH 135 starts 200px above the top of the view.
    scrollTo(700);
    await act(() => router.navigate("/app/courses/CS%20341"));
    firstRowGrowth = 28;
    await act(() => router.navigate(-1));
    expect(scrollTop).toBe(728);
  });

  it("leaves the scroll alone when the search changes in place, and starts at the top on a new entry", async () => {
    const router = mount();
    scrollTo(900);
    await act(() => router.navigate("/app/courses?q=algo", { replace: true }));
    expect(scrollTop).toBe(900);
    await act(() => router.navigate("/app/courses?q=neural"));
    expect(scrollTop).toBe(0);
  });

  it("goes back to where an earlier entry of the explorer was when Back returns to it", async () => {
    const router = mount();
    scrollTo(1200);
    await act(() => router.navigate("/app/courses?sort=reviews"));
    scrollTo(300);
    await act(() => router.navigate(-1));
    expect(scrollTop).toBe(1200);
  });
});
