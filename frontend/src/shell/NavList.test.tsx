import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavList } from "./NavList";

// The navigation takes each destination's loader from this module when it is first imported, so
// the fakes have to be in place before that. They are plain functions, not vi.fn(): a Vitest spy
// attaches its own handler to every promise it returns, which would hide an unhandled rejection.
const pages = vi.hoisted(() => {
  const state = { requested: [] as string[], failure: null as Error | null };
  const loader = (page: string) => (): Promise<unknown> => {
    state.requested.push(page);
    return state.failure === null ? Promise.resolve({}) : Promise.reject(state.failure);
  };
  return {
    state,
    pageLoaders: {
      chat: loader("chat"),
      schedule: loader("schedule"),
      courses: loader("courses"),
      watchlist: loader("watchlist"),
      settings: loader("settings"),
    },
  };
});
vi.mock("@/app/pages", () => ({ pageLoaders: pages.pageLoaders }));

function renderNav() {
  render(
    <MemoryRouter initialEntries={["/app/chat"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <NavList />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const link = (name: string) => screen.getByRole("link", { name });

describe("NavList prefetch (map 5.9)", () => {
  const unhandled = vi.fn();
  afterEach(() => {
    process.off("unhandledRejection", unhandled);
    pages.state.requested = [];
    pages.state.failure = null;
  });

  it("fetches a page’s code once when its link is hovered, and no other page’s", async () => {
    const user = renderNav();

    await user.hover(link("Courses"));

    expect(pages.state.requested).toEqual(["courses"]);
  });

  it("fetches a page’s code once when its link gets keyboard focus", async () => {
    const user = renderNav();

    await user.tab();

    expect(link("AI Chat")).toHaveFocus();
    expect(pages.state.requested).toEqual(["chat"]);
  });

  it("stays silent when a prefetch fails: the click that may follow reports it", async () => {
    process.on("unhandledRejection", unhandled);
    const consoleError = vi.spyOn(console, "error");
    pages.state.failure = new TypeError("Failed to fetch dynamically imported module");
    const user = renderNav();

    await user.hover(link("Schedule"));
    // Node reports an unhandled rejection once the microtasks have run, before the next timer.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(pages.state.requested).toEqual(["schedule"]);
    expect(unhandled).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
