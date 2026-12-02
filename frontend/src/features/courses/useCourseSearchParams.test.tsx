import { act, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routerFutureFlags } from "@/app/router";
import { type CourseSearchState, SEARCH_DEBOUNCE_MS, useCourseSearchParams } from "./useCourseSearchParams";

let state: CourseSearchState | null = null;

function Probe() {
  state = useCourseSearchParams();
  return null;
}

function current(): CourseSearchState {
  if (state === null) throw new Error("The hook has not rendered.");
  return state;
}

function mount(path = "/app/courses") {
  const router = createMemoryRouter([{ path: "/app/courses", element: <Probe /> }], { initialEntries: [path], future: routerFutureFlags });
  render(<RouterProvider router={router} future={{ v7_startTransition: true }} />);
  return {
    router,
    search: () => router.state.location.search,
  };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  state = null;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the search text (CO-02)", () => {
  it("shows every keystroke at once and puts the text in the address 400 ms after the last one, not before", async () => {
    const page = mount();
    const entry = page.router.state.location.key;
    act(() => current().setDraft("c"));
    await wait(200);
    act(() => current().setDraft("cs"));
    expect(current().draft).toBe("cs");
    await wait(SEARCH_DEBOUNCE_MS - 1);
    expect(page.search()).toBe("");
    expect(current().params.q).toBe("");
    // Not even an unchanged address is written while typing.
    expect(page.router.state.location.key).toBe(entry);
    await wait(1);
    expect(page.search()).toBe("?q=cs");
    expect(current().params.q).toBe("cs");
  });

  it("replaces the history entry, so Back leaves the explorer instead of undoing a keystroke", async () => {
    const page = mount();
    act(() => current().setDraft("algo"));
    await wait(SEARCH_DEBOUNCE_MS);
    expect(page.router.state.historyAction).toBe("REPLACE");
  });

  it("searches at once on Enter", () => {
    const page = mount();
    act(() => current().setDraft("cs135"));
    act(() => current().commitDraft());
    expect(page.search()).toBe("?q=cs135");
  });

  it("follows the address when it changes from outside, and a pause in older typing does not overwrite it", async () => {
    const page = mount("/app/courses?q=abc");
    expect(current().draft).toBe("abc");
    act(() => current().setDraft("abcd"));
    await act(() => page.router.navigate("/app/courses?q=xyz"));
    expect(current().draft).toBe("xyz");
    await wait(SEARCH_DEBOUNCE_MS * 2);
    expect(page.search()).toBe("?q=xyz");
    expect(current().draft).toBe("xyz");
  });

  it("empties the box when a link opens the explorer with no search", async () => {
    const page = mount("/app/courses?q=algo&level=300");
    await act(() => page.router.navigate("/app/courses"));
    expect(current().draft).toBe("");
    await wait(SEARCH_DEBOUNCE_MS);
    expect(page.search()).toBe("");
  });
});

describe("filters and the sort (CO-08, CO-10, CO-19)", () => {
  it("go into the address at once, replacing the entry, with what is being typed", () => {
    const page = mount("/app/courses?scenario=sparse");
    act(() => current().setDraft("neural"));
    act(() => current().update({ breadth: "Applied Science", sortBy: "alpha" }));
    expect(page.search()).toBe("?scenario=sparse&q=neural&breadth=Applied+Science&sort=alpha");
    expect(page.router.state.historyAction).toBe("REPLACE");
    expect(current().params).toMatchObject({ q: "neural", breadth: "Applied Science", sortBy: "alpha" });
  });

  it("count what is on, take one off, and clear all but the text", () => {
    const page = mount("/app/courses?q=algo&breadth=Pure+Science&level=300&min=4&metric=easy&sort=code&offered=1");
    expect(current().activeFilterCount).toBe(5);
    act(() => current().removeFilter("rating"));
    expect(page.search()).toBe("?q=algo&breadth=Pure+Science&level=300&sort=code&offered=1");
    expect(current().activeFilterCount).toBe(3);
    act(() => current().clearFilters());
    expect(page.search()).toBe("?q=algo");
    expect(current().activeFilterCount).toBe(0);
  });

  it("drops the metric from the address with the minimum rating (CO-05, CO-09)", () => {
    const page = mount("/app/courses?min=4&metric=easy");
    act(() => current().update({ minRating: 0 }));
    expect(page.search()).toBe("");
    expect(current().params.ratingMetric).toBe("liked");
  });
});
