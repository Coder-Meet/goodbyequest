import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatCount } from "@/lib/format";
import { setStoreUser } from "@/stores/createUserStore";
import { errorResponses } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";
import { replayTour } from "./index";
import { drawAt, findTourCard, openTourAt, storeTour, TOUR_TITLES, tourKey } from "./testing";
import { tourStore } from "./tourStore";

afterEach(() => {
  vi.restoreAllMocks();
});

const storedTour = (): unknown => JSON.parse(window.localStorage.getItem(tourKey()) ?? "null");

const button = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name });
/** The counter as a screen reader reads it ("Step 3 of 6"); "Step" is for screen readers only. */
const progress = (dialog: HTMLElement) => within(dialog).getByText(/^\d of 6$/);

/**
 * A browser keeps a closing Radix element mounted until its exit animation ends. jsdom runs no
 * animations, so the card would go at once; this has every closing element report an exit
 * animation that never ends, so that a test can look at the card while it animates out.
 */
function holdExitAnimations(): void {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudoElement) => {
    const style = computedStyle(element, pseudoElement);
    return new Proxy(style, {
      get(target, key): unknown {
        if (key === "animationName") return element.getAttribute("data-state") === "closed" ? "held-exit" : "none";
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });
}

/** Closed for good, with the step it closed on kept (a replay starts at the first card anyway). */
async function expectClosedAndSeen(step: number) {
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(storedTour()).toMatchObject({ state: { seen: true, step } });
  expect(window.localStorage.getItem("coursematch-tour-seen")).toBe("true");
}

describe("opening by itself (TO-01, TO-09, TO-13)", () => {
  it("opens on the first page of an account that has not seen it, as a labelled modal dialog with focus on Next", async () => {
    const { router } = openTourAt("/app/courses");
    const dialog = await findTourCard(TOUR_TITLES[0]);
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleDescription(/You still enrol on Quest; this is where you plan\.$/);
    await waitFor(() => expect(button(dialog, "Next")).toHaveFocus());
    expect(button(dialog, "Close the tour")).toBeVisible();
    // The first card opens no page.
    expect(router.state.location.pathname).toBe("/app/courses");
  });

  it("does not open for an account that has seen it", async () => {
    storeTour({ seen: true, step: 0 });
    renderWithProviders({ route: "/app/chat" });
    await waitFor(() => expect(document.getElementById("main-content")).toBeInTheDocument());
    await expect(screen.findByRole("dialog", {}, { timeout: 300 })).rejects.toThrow();
  });

  it("keeps the page behind out of reach: hidden from assistive technology, no pointer, focus held in the card", async () => {
    const { user } = openTourAt("/app/chat");
    const dialog = await findTourCard(TOUR_TITLES[0]);
    expect(document.getElementById("main-content")?.closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    expect(document.body.style.pointerEvents).toBe("none");
    for (let press = 0; press < 5; press += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
  });

  it("resumes on a deep link at the saved card without moving the reader (TO-08, TO-09)", async () => {
    const { router } = openTourAt("/app/courses/CS%20341", 3);
    const dialog = await findTourCard(TOUR_TITLES[3]);
    expect(progress(dialog)).toHaveTextContent("Step 4 of 6");
    expect(router.state.location.pathname).toBe("/app/courses/CS%20341");
    expect(router.state.historyAction).toBe("POP");
  });

  it("starts at the first card when the saved step is not a card, instead of crashing (TO-14, BUG-59)", async () => {
    openTourAt("/app/watchlist", 2.5);
    const dialog = await findTourCard(TOUR_TITLES[0]);
    expect(progress(dialog)).toHaveTextContent("Step 1 of 6");
  });

  it("works in a browser that refuses storage, rather than falling to the crash screen (BUG-59)", async () => {
    const blocked = () => {
      throw new DOMException("Storage is blocked.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
    const { user } = renderWithProviders({ route: "/app/settings" });
    await waitFor(() => expect(document.getElementById("main-content")).toBeInTheDocument());
    act(() => replayTour());
    const dialog = await findTourCard(TOUR_TITLES[0]);
    await user.click(button(dialog, "Next"));
    expect(dialog).toHaveAccessibleName(TOUR_TITLES[1]);
    await user.click(button(dialog, "Skip tour"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.getElementById("main-content")).toBeInTheDocument();
  });

  it("waits until the terms load, so a student whose terms failed reaches Retry, and meets the tour after it", async () => {
    // Not a status the client retries by itself, so the term gate shows its error at once.
    server.use(http.get("*/api/terms", () => errorResponses.detail(404, "Not Found"), { once: true }));
    const { user } = openTourAt("/app/chat");
    const retry = await screen.findByRole("button", { name: "Retry" });
    await expect(screen.findByRole("dialog", {}, { timeout: 300 })).rejects.toThrow();

    await user.click(retry);
    expect(await findTourCard(TOUR_TITLES[0])).toHaveAccessibleDescription(/^Plan your Winter 2027 term here:/);
    expect(storedTour()).toMatchObject({ state: { seen: false, step: 0 } });
  });

  it("is never shown over another account’s stores, such as while signing out", async () => {
    storeTour({ seen: false, step: 1 });
    storeTour({ seen: false, step: 1 }, "someone-else");
    // Settings, not the chat: the chat moves to its last conversation on its own, and any move
    // makes the shell scope the stores back to the signed-in account, whose tour is rightly open.
    renderWithProviders({ route: "/app/settings" });
    await findTourCard(TOUR_TITLES[1]);
    act(() => setStoreUser("someone-else"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("moving through the cards (TO-02, TO-03, TO-04, TO-10, TO-15)", () => {
  it("shows six cards with a counter and progress slots, opening each card’s page as Next is pressed", async () => {
    const { router, user } = openTourAt("/app/courses");
    const dialog = await findTourCard(TOUR_TITLES[0]);
    // The chat card's page opens the last conversation in place (CH-02).
    const pages = [null, "/app/chat/9301", "/app/schedule", "/app/courses", "/app/watchlist", "/app/settings"];
    for (const [step, title] of TOUR_TITLES.entries()) {
      await waitFor(() => expect(dialog).toHaveAccessibleName(title));
      expect(progress(dialog)).toHaveTextContent(`Step ${step + 1} of 6`);
      const slots = progress(dialog).parentElement?.querySelectorAll("[aria-hidden='true'] > span");
      expect(Array.from(slots ?? [], (slot) => slot.classList.contains("bg-current"))).toEqual(
        Array.from({ length: 6 }, (_, slot) => slot <= step),
      );
      await waitFor(() => expect(router.state.location.pathname).toBe(pages[step] ?? "/app/courses"));
      if (step > 0) expect(router.state.historyAction).toBe("REPLACE");
      if (step < 5) await user.click(button(dialog, "Next"));
    }
    expect(within(dialog).queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    expect(storedTour()).toMatchObject({ state: { seen: false, step: 5 } });
  });

  it("goes back one card and its page; the first card has no Back and opens nothing", async () => {
    const { router, user } = openTourAt("/app/watchlist", 2);
    const dialog = await findTourCard(TOUR_TITLES[2]);
    await user.click(button(dialog, "Back"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9301"));
    expect(dialog).toHaveAccessibleName(TOUR_TITLES[1]);
    expect(router.state.historyAction).toBe("REPLACE");

    await user.click(button(dialog, "Back"));
    expect(dialog).toHaveAccessibleName(TOUR_TITLES[0]);
    expect(within(dialog).queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    // Back took its own button away: focus goes to Next, not to the page behind.
    expect(button(dialog, "Next")).toHaveFocus();
    expect(router.state.location.pathname).toBe("/app/chat/9301");
  });

  it("announces each new card to screen readers once the reader moves", async () => {
    const { user } = openTourAt("/app/chat");
    const dialog = await findTourCard(TOUR_TITLES[0]);
    const status = dialog.querySelector("[aria-live='polite']");
    expect(status).toHaveTextContent(/^$/);
    await user.click(button(dialog, "Next"));
    expect(status).toHaveTextContent("Step 2 of 6: AI course advisor");
  });

  it("ends with Get started, which closes the tour on AI Chat (TO-15)", async () => {
    const { router, user } = openTourAt("/app/watchlist", 5);
    const dialog = await findTourCard(TOUR_TITLES[5]);
    await user.click(button(dialog, "Get started"));
    await expectClosedAndSeen(5);
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9301"));
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("replaces history, so after the tour Back leaves for the page before it (TO-10)", async () => {
    storeTour({ seen: true, step: 0 });
    const { router, user } = renderWithProviders({ route: "/app/watchlist" });
    await act(() => router.navigate("/app/courses"));
    act(() => tourStore.setState({ seen: false, step: 0 }));
    const dialog = await findTourCard(TOUR_TITLES[0]);
    await user.click(button(dialog, "Next"));
    await user.click(button(dialog, "Next"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/schedule"));
    await user.click(button(dialog, "Skip tour"));
    await expectClosedAndSeen(2);

    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/app/watchlist");
  });

  it("does not undo the browser’s Back during the tour (TO-10, BUG-24)", async () => {
    storeTour({ seen: true, step: 0 });
    const { router, user } = renderWithProviders({ route: "/app/watchlist" });
    await act(() => router.navigate("/app/courses"));
    act(() => tourStore.setState({ seen: false, step: 1 }));
    const dialog = await findTourCard(TOUR_TITLES[1]);
    await user.click(button(dialog, "Next"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/schedule"));

    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/app/watchlist");
    await new Promise((settle) => setTimeout(settle, 50));
    expect(router.state.location.pathname).toBe("/app/watchlist");
    expect(dialog).toHaveAccessibleName(TOUR_TITLES[2]);
  });

  it("keeps the card and the page on the same step after a double click on Next (TO-11)", async () => {
    const { router, user } = openTourAt("/app/watchlist");
    const dialog = await findTourCard(TOUR_TITLES[0]);
    await user.dblClick(button(dialog, "Next"));
    expect(dialog).toHaveAccessibleName(TOUR_TITLES[2]);
    await waitFor(() => expect(router.state.navigation.state).toBe("idle"));
    expect(router.state.location.pathname).toBe("/app/schedule");
  });
});

describe("closing (TO-05, TO-06, TO-07)", () => {
  it.each(TOUR_TITLES.map((title, step) => [step + 1, title, step] as const))("offers Skip tour on card %i (%s)", async (_, title, step) => {
    const { router, user } = openTourAt("/app/watchlist", step);
    const dialog = await findTourCard(title);
    const before = router.state.location.pathname;
    await user.click(button(dialog, "Skip tour"));
    await expectClosedAndSeen(step);
    expect(router.state.location.pathname).toBe(before);
  });

  it("closes with the close button the same way", async () => {
    const { user } = openTourAt("/app/chat", 3);
    const dialog = await findTourCard(TOUR_TITLES[3]);
    await user.click(button(dialog, "Close the tour"));
    await expectClosedAndSeen(3);
  });

  it("closes with Escape the same way, and puts focus on the page", async () => {
    const { user } = openTourAt("/app/chat", 2);
    await findTourCard(TOUR_TITLES[2]);
    await user.keyboard("{Escape}");
    await expectClosedAndSeen(2);
    expect(document.getElementById("main-content")).toHaveFocus();
  });

  it("stays open after a click on the dimmed page", async () => {
    openTourAt("/app/chat", 1);
    const dialog = await findTourCard(TOUR_TITLES[1]);
    const scrim = document.querySelector("[data-tour-scrim]");
    expect(scrim).not.toBeNull();
    if (scrim === null) return;
    fireEvent.pointerDown(scrim);
    fireEvent.click(scrim);
    fireEvent.pointerDown(document.body);
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: TOUR_TITLES[1] })).toBe(dialog);
    expect(storedTour()).toMatchObject({ state: { seen: false, step: 1 } });
  });

  it.each(["Skip tour", "Escape"] as const)(
    "keeps the card closed with %s on screen as it was while it animates out, and ignores late clicks on Next and Back",
    async (how) => {
      holdExitAnimations();
      const { router, user } = openTourAt("/app/courses", 3);
      const dialog = await findTourCard(TOUR_TITLES[3]);
      if (how === "Escape") await user.keyboard("{Escape}");
      else await user.click(button(dialog, how));

      await waitFor(() => expect(dialog).toHaveAttribute("data-state", "closed"));
      expect(document.querySelector("[data-tour-scrim]")).toHaveAttribute("data-state", "closed");
      // Such as the second click of a double click: neither the card, the page nor the saved step moves.
      for (const late of [null, "Next", "Back"] as const) {
        if (late !== null) await user.click(button(dialog, late));
        await waitFor(() => expect(router.state.navigation.state).toBe("idle"));
        expect(dialog).toBeInTheDocument();
        expect(dialog).toHaveAccessibleName(TOUR_TITLES[3]);
        expect(progress(dialog)).toHaveTextContent("Step 4 of 6");
        expect(router.state.location.pathname).toBe("/app/courses");
        expect(storedTour()).toMatchObject({ state: { seen: true, step: 3 } });
      }
    },
  );
});

describe("where the card sits (DESIGN-SPEC f)", () => {
  it("sits on top of a phone’s tab bar, with the ring on its tab", async () => {
    // This tree's shell draws no tab bar, so the test draws one; the shell's own links are not drawn in jsdom.
    const tabBar = document.createElement("nav");
    const chatTab = document.createElement("a");
    chatTab.href = "/app/chat";
    tabBar.append(chatTab);
    document.body.append(tabBar);
    try {
      drawAt(tabBar, { top: window.innerHeight - 60, left: 0, width: 360, height: 60 });
      drawAt(chatTab, { top: window.innerHeight - 60, left: 72, width: 72, height: 60 });
      openTourAt("/app/chat", 1);
      const dialog = await findTourCard(TOUR_TITLES[1]);
      expect(dialog.style.bottom).toBe("60px");
      expect(document.querySelector<HTMLElement>("[data-tour-ring]")?.style).toMatchObject({
        top: `${window.innerHeight - 56}px`,
        left: "78px",
        width: "60px",
        height: "52px",
      });
    } finally {
      tabBar.remove();
    }
  });
});

describe("replaying from Settings (TO-12)", () => {
  it("reopens at the first card at once, says so, and goes to AI Chat", async () => {
    storeTour({ seen: true, step: 0 });
    const { router } = renderWithProviders({ route: "/app/settings" });
    await waitFor(() => expect(document.getElementById("main-content")).toBeInTheDocument());
    act(() => replayTour());
    const dialog = await findTourCard(TOUR_TITLES[0]);
    expect(progress(dialog)).toHaveTextContent("Step 1 of 6");
    expect(await screen.findByText("Starting tour…")).toBeInTheDocument();
    // The pushed /app/chat is replaced by the last conversation (CH-02).
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/chat/9301"));
    expect(router.state.historyAction).toBe("REPLACE");
  });
});

describe("what the cards state (TO-16)", () => {
  it("names the newest posted term on the last card, from the terms the app loaded", async () => {
    openTourAt("/app/settings", 5);
    const dialog = await findTourCard(TOUR_TITLES[5]);
    expect(dialog).toHaveAccessibleDescription("Spring 2027 course data is available. Switch terms anytime from the term menu or Settings.");
    expect(within(dialog).getByText("Posted right now: Spring 2027 and Winter 2027.")).toBeVisible();
  });

  it("names the selected term on the first card", async () => {
    openTourAt("/app/chat");
    expect(await findTourCard(TOUR_TITLES[0])).toHaveAccessibleDescription(/^Plan your Winter 2027 term here:/);
  });

  it("states the catalogue’s size on the course explorer’s card as it opens, asked for on the card before", async () => {
    const searchedOnStep: number[] = [];
    const onRequest = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname === "/api/courses/search") searchedOnStep.push(tourStore.getState().step);
    };
    server.events.on("request:start", onRequest);
    try {
      const { backend, queryClient, user } = openTourAt("/app/schedule", 2);
      const dialog = await findTourCard(TOUR_TITLES[2]);
      await waitFor(() => expect(searchedOnStep).toEqual([2]));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));

      await user.click(button(dialog, "Next"));
      expect(dialog).toHaveAccessibleName(TOUR_TITLES[3]);
      const total = formatCount(backend.db().catalog.courses.size);
      expect(dialog).toHaveAccessibleDescription(`Search ${total} courses by keyword and filter by rating, level and breadth category. Seat counts included.`);
    } finally {
      server.events.removeListener("request:start", onRequest);
    }
  });
});
