import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished } from "vitest";
import { isRecord } from "@/api/isRecord";
import { MAIN_CONTENT_ID } from "@/shell/SkipLink";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";
import {
  findRowFor,
  fillJsdomGapsForSelect,
  holdRequests,
  openExplorer,
  preloadExplorer,
  recordQueries,
  resultCount,
  rowCodes,
  rowFor,
  SEARCH_PATH,
} from "./testing/explorer";
import { setPhoneWidth } from "./testing/phoneWidth";
import { installFakeViewport } from "./testing/visibility";

fillJsdomGapsForSelect();
preloadExplorer();

/** The first course of the default search (most reviewed first, CO-01) in the demo catalogue. */
const FIRST_LISTED = "CS 115";

const searchBox = () => screen.getByRole("searchbox", { name: "Search courses" });
const choice = (group: string, option: string) => within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name: option });
const queryOf = (params: URLSearchParams | undefined) => Object.fromEntries(params ?? []);
const courseList = () => screen.getByRole("region", { name: "Courses" });
const serverError = () => new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
/** Long enough for a request that is coming to have been made. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)));

describe("the first search (CO-01, CO-12)", () => {
  it("runs one search, most reviewed first for the selected term 30 at a time, and shows a named loading state and a dash until it answers", async () => {
    const searches = recordQueries(SEARCH_PATH);
    const gate = holdRequests("*/api/courses/search");
    await openExplorer();
    expect(await screen.findByText("Loading courses…")).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent("– courses · no filters");
    expect(screen.queryByText("No courses found.")).toBeNull();
    expect(screen.queryByText(/0 courses/)).toBeNull();

    gate.open();
    await findRowFor(FIRST_LISTED);
    expect(resultCount()).toHaveTextContent("166 courses · no filters");
    expect(screen.queryByText("Loading courses…")).toBeNull();
    // The rail counts the catalogue with a one-row search of its own; the list sends exactly one.
    expect(searches.map(queryOf).filter((query) => query.limit !== "1")).toEqual([{ sort_by: "reviews", term: "1271", limit: "30", offset: "0" }]);
    expect(rowCodes()).toHaveLength(30);
  });

  it("prints a large total with thousands separators and one course in the singular (CO-11, CO-12)", async () => {
    server.use(
      http.get("*/api/courses/search", ({ request }) => {
        if (new URL(request.url).searchParams.get("q") !== null) return undefined;
        return HttpResponse.json({ results: [], total: 10_950 });
      }),
    );
    const { user } = await openExplorer();
    await waitFor(() => expect(resultCount()).toHaveTextContent("10,950 courses · no filters"));
    expect(screen.getByRole("heading", { level: 1, name: "Courses" }).parentElement).toHaveTextContent("Courses10,950Winter 2027");
    await user.type(searchBox(), "cs135");
    await waitFor(() => expect(resultCount()).toHaveTextContent("1 course · no filters"));
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });
});

describe("typing a search (CO-02, CO-03)", () => {
  it("shows the text at once and searches from the first page after the pause; cs135 finds CS 135", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);
    await user.type(searchBox(), "cs135");
    expect(searchBox()).toHaveValue("cs135");
    expect(searches).toHaveLength(0);
    // CS 135 is on the first page already (the ninth most reviewed): wait for the search's answer.
    await waitFor(() => expect(rowCodes()).toEqual(["CS 135"]));
    expect(searches.map(queryOf)).toEqual([{ q: "cs135", sort_by: "reviews", term: "1271", limit: "30", offset: "0" }]);
  });

  it("searches at once on Enter", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);
    await user.type(searchBox(), "CS 479{Enter}");
    await waitFor(() => expect(searches).toHaveLength(1));
    expect(searches[0]?.get("q")).toBe("CS 479");
  });

  it("never shows an earlier search’s results under a later one, whichever answers last (BUG-09)", async () => {
    const { user, queryClient } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const slow = holdRequests("*/api/courses/search", (request) => new URL(request.url).searchParams.get("q") === "cs");
    await user.type(searchBox(), "cs");
    await waitFor(() => expect(slow.held()).toBe(1));
    await user.type(searchBox(), " 341");
    // CS 341 is on the default first page too: wait for the later search's answer.
    await waitFor(() => expect(rowCodes()).toEqual(["CS 341"]));
    slow.open();
    // Awaited, not slept: the earlier search is no longer being fetched. Either the app cancelled it
    // when the search changed (its late answer can then never land), or its answer has been read.
    await waitFor(() => expect(queryClient.isFetching({ predicate: ({ queryKey }) => isRecord(queryKey[2]) && queryKey[2].q === "cs" })).toBe(0));
    expect(rowCodes()).toEqual(["CS 341"]);
    expect(resultCount()).toHaveTextContent("1 course · no filters");
    // Two searches through the real typing pause and three renders of the list: room for a busy machine.
  }, 15_000);

  it("puts the cursor in the box with /, but not while typing elsewhere", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    await user.click(document.body);
    await user.keyboard("/");
    expect(searchBox()).toHaveFocus();
    expect(searchBox()).toHaveValue("");

    // A slash typed in the box is a character of the search ("CS/ECE").
    await user.type(searchBox(), "a/b");
    expect(searchBox()).toHaveValue("a/b");
    expect(searchBox()).toHaveFocus();

    // Another field, and an open dialog, keep their own "/".
    const note = document.createElement("textarea");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.tabIndex = -1;
    document.body.append(note, dialog);
    try {
      await user.click(note);
      await user.keyboard("/");
      expect(note).toHaveFocus();
      expect(note).toHaveValue("/");

      dialog.focus();
      await user.keyboard("/");
      expect(dialog).toHaveFocus();
      expect(searchBox()).toHaveValue("a/b");
    } finally {
      note.remove();
      dialog.remove();
    }
  });
});

describe("filters and sort (CO-04 to CO-10)", () => {
  it("offers single-choice groups for breadth, level and minimum rating, the offered toggle and seven sorts (CO-06)", async () => {
    const { user } = await openExplorer();
    const options = (group: string) => within(screen.getByRole("radiogroup", { name: group })).getAllByRole("radio").map((radio) => radio.textContent);
    expect(options("Breadth")).toEqual(["All", "Humanities", "Social Science", "Pure Science", "Applied Science"]);
    expect(options("Level")).toEqual(["Any", "100+", "200+", "300+", "400+"]);
    expect(options("Minimum rating")).toEqual(["Any", "3.0+", "3.5+", "4.0+", "4.5+"]);
    expect(screen.getByRole("checkbox", { name: "Offered this term" })).not.toBeChecked();
    for (const group of ["Breadth", "Level", "Minimum rating"]) {
      expect(within(screen.getByRole("radiogroup", { name: group })).getAllByRole("radio", { checked: true })).toHaveLength(1);
    }

    const sort = screen.getByRole("combobox", { name: "Sort" });
    expect(sort).toHaveTextContent("Most reviewed");
    sort.focus();
    await user.keyboard("{Enter}");
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Most reviewed",
      "Highest liked",
      "Easiest",
      "Most useful",
      "Course code",
      "A to Z",
      "Z to A",
    ]);
  });

  it("searches again at once from the first page with each choice’s parameter (CO-08)", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);

    await user.click(choice("Breadth", "Pure Science"));
    await waitFor(() => expect(searches).toHaveLength(1));
    await user.click(choice("Level", "300+"));
    await waitFor(() => expect(searches).toHaveLength(2));
    await user.click(choice("Minimum rating", "3.5+"));
    await waitFor(() => expect(searches).toHaveLength(3));
    await user.click(screen.getByRole("checkbox", { name: "Offered this term" }));
    await waitFor(() => expect(searches).toHaveLength(4));
    await user.click(screen.getByRole("combobox", { name: "Sort" }));
    await user.click(await screen.findByRole("option", { name: "A to Z" }));
    await waitFor(() => expect(searches).toHaveLength(5));

    expect(searches.map(queryOf).at(-1)).toEqual({
      breadth: "Pure Science",
      min_level: "300",
      min_rating: "3.5",
      rating_metric: "liked",
      sort_by: "alpha",
      offered_term: "true",
      term: "1271",
      limit: "30",
      offset: "0",
    });
    expect(searches.every((params) => params.get("offset") === "0")).toBe(true);
  });

  it("offers the rating it applies to only with a minimum, and sends it only then (CO-09)", async () => {
    const { user, router } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);
    expect(screen.queryByRole("radiogroup", { name: "Applies to" })).toBeNull();
    await user.click(choice("Minimum rating", "4.0+"));
    await user.click(await screen.findByRole("radio", { name: "Easy" }));
    await waitFor(() => expect(searches.map((params) => params.get("rating_metric"))).toEqual(["liked", "easy"]));
    expect(searches.map((params) => params.get("min_rating"))).toEqual(["4", "4"]);
    await user.click(choice("Minimum rating", "Any"));
    await waitFor(() => expect(screen.queryByRole("radiogroup", { name: "Applies to" })).toBeNull());
    expect(router.state.location.search).toBe("");
    // Back to the first search, which is still fresh: nothing is asked again, and nothing ever went without a minimum.
    await settle();
    expect(searches.filter((params) => params.get("rating_metric") !== null && params.get("min_rating") === null)).toEqual([]);
  });

  it("counts the rating it applies to only while a minimum is set: 4.0+, Easy, then Any leaves nothing to clear (CO-05, BUG-62)", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    await user.click(choice("Minimum rating", "4.0+"));
    await user.click(choice("Applies to", "Easy"));
    await waitFor(() => expect(resultCount()).toHaveTextContent("· 2 filters"));
    expect(screen.getByRole("button", { name: "Clear all filters" })).toBeInTheDocument();
    await user.click(choice("Minimum rating", "Any"));
    await waitFor(() => expect(resultCount()).toHaveTextContent("· no filters"));
    expect(screen.queryByRole("button", { name: "Clear all filters" })).toBeNull();
  });

  it("keeps the sort outside the filters and out of their count (CO-07)", async () => {
    const { user } = await openExplorer({ route: "/app/courses?sort=reviews" });
    await waitFor(() => expect(resultCount()).toHaveTextContent("166 courses · no filters"));
    const filters = screen.getByRole("group", { name: "Filters and sort" });
    expect(within(filters).getByRole("combobox", { name: "Sort" })).toHaveTextContent("Most reviewed");
    expect(screen.queryByRole("button", { name: "Clear all filters" })).toBeNull();
    await user.click(choice("Level", "100+"));
    await waitFor(() => expect(resultCount()).toHaveTextContent("· 1 filter"));
  });

  it("clears every filter and the sort in one search, and keeps the text (CO-10)", async () => {
    const { user, router } = await openExplorer({ route: "/app/courses?q=algo&breadth=Applied+Science&level=300&min=3&metric=useful&sort=code&offered=1" });
    await waitFor(() => expect(resultCount()).toHaveTextContent("· 5 filters"));
    const searches = recordQueries(SEARCH_PATH);
    await user.click(screen.getByRole("button", { name: "Clear all filters" }));
    await waitFor(() => expect(searches).toHaveLength(1));
    expect(queryOf(searches[0])).toEqual({ q: "algo", sort_by: "reviews", term: "1271", limit: "30", offset: "0" });
    expect(router.state.location.search).toBe("?q=algo");
    expect(searchBox()).toHaveValue("algo");
    expect(screen.queryByRole("button", { name: "Clear all filters" })).toBeNull();
  });

  it("on phones, puts the filters in a sheet behind a button that counts them, and searches as they change (CO-04)", async () => {
    setPhoneWidth();
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    expect(screen.queryByRole("radiogroup", { name: "Breadth" })).toBeNull();
    const button = screen.getByRole("button", { name: "Filters · none" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    // The sort stays outside the sheet (CO-07).
    expect(screen.getByRole("combobox", { name: "Sort" })).toBeInTheDocument();

    await user.click(button);
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    expect(within(sheet).getByRole("button", { name: "Clear all" })).toBeDisabled();
    expect(within(sheet).getByText("Nothing to clear")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("radio", { name: "Humanities" }));
    await waitFor(() => expect(within(sheet).getByRole("button", { name: /^Show \d+ courses?$/ })).toBeInTheDocument());
    const show = within(sheet).getByRole("button", { name: /^Show \d+ courses?$/ });
    expect(show).not.toHaveTextContent("166");
    await user.click(show);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Filters · 1" })).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent(/^\d+ courses?$/);
  });
});

describe("the address holds the search (CO-19)", () => {
  it("reproduces a copied address: the box, the choices and the request", async () => {
    const searches = recordQueries(SEARCH_PATH);
    await openExplorer({ route: "/app/courses?q=algo&level=300&sort=code&offered=1" });
    await waitFor(() => expect(searches.filter((params) => params.has("q"))).toHaveLength(1));
    expect(queryOf(searches.find((params) => params.has("q")))).toEqual({
      q: "algo",
      min_level: "300",
      sort_by: "code",
      offered_term: "true",
      term: "1271",
      limit: "30",
      offset: "0",
    });
    expect(searchBox()).toHaveValue("algo");
    expect(choice("Level", "300+")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Offered this term" })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "Sort" })).toHaveTextContent("Course code");
  });

  it("writes typing and choices to the address, replacing the entry each time", async () => {
    const { user, router } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    await user.type(searchBox(), "neural");
    await waitFor(() => expect(router.state.location.search).toBe("?q=neural"));
    await user.click(choice("Breadth", "Applied Science"));
    expect(router.state.location.search).toBe("?q=neural&breadth=Applied+Science");
    expect(router.state.historyAction).toBe("REPLACE");
  });
});

describe("paging (CO-13 to CO-15)", () => {
  const sentinel = (watched: Element[]) => {
    const end = watched.find((element) => element.tagName === "DIV");
    if (end === undefined) throw new Error("The end of the list is not being watched.");
    return end;
  };

  it("watches the rows 200px and the end of the list 800px ahead of the shell’s scrolling main, not of the window (BUG-63, CO-13, CO-24)", async () => {
    // jsdom applies no Tailwind: this gives the shell's <main> the scrolling its classes give it in a browser.
    const scrolls = document.createElement("style");
    scrolls.textContent = `#${MAIN_CONTENT_ID} { overflow-y: auto; }`;
    document.head.append(scrolls);
    onTestFinished(() => scrolls.remove());
    const { viewport } = await openExplorer();
    const first = await findRowFor(FIRST_LISTED);
    const main = screen.getByRole("main");

    const rows = viewport.observerOf(first);
    expect(rows?.root).toBe(main);
    expect(rows?.rootMargin).toBe("0px 0px 200px 0px");
    const end = viewport.observerOf(sentinel(viewport.watched()));
    expect(end?.root).toBe(main);
    expect(end?.rootMargin).toBe("0px 0px 800px 0px");
    // One observer per look-ahead, shared by every row.
    expect(new Set(screen.getAllByRole("article").map((row) => viewport.observerOf(row)))).toEqual(new Set([rows]));
  });

  it("loads the next 30 near the end, says so while it loads, and stops when a page comes back short (CO-13)", async () => {
    const { viewport } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);
    const gate = holdRequests("*/api/courses/search", (request) => new URL(request.url).searchParams.get("offset") === "30");
    viewport.show(sentinel(viewport.watched()));
    expect(await screen.findByText("Loading more courses…")).toBeInTheDocument();
    gate.open();
    // The end stays in view, so pages keep coming until the last, short one: 166 = 5 × 30 + 16.
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(166));
    await settle();
    expect(searches.map((params) => params.get("offset"))).toEqual(["30", "60", "90", "120", "150"]);
    expect(screen.queryByText("Loading more courses…")).toBeNull();
    expect(new Set(rowCodes()).size).toBe(166);
    // Five pages of rows to draw: more than the default five seconds on a busy test runner.
  }, 20_000);

  it("asks for the next page only while the end is still in reach when it is measured, not on an older answer", async () => {
    const { viewport } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);
    const end = sentinel(viewport.watched());
    // The observer says the end is in view, but the list has just grown and the end is far below.
    end.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 5000, width: 800, height: 1 });
    viewport.show(end);
    await settle();
    expect(searches).toHaveLength(0);
    // The student scrolls on: the observer sees the end leave and come back.
    viewport.hide(end);
    end.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 700, width: 800, height: 1 });
    viewport.show(end);
    await waitFor(() => expect(searches.map((params) => params.get("offset"))).toEqual(["30"]));
  });

  it("never adds a page asked for under an earlier search (CO-14, BUG-09)", async () => {
    const { user, viewport } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const gate = holdRequests("*/api/courses/search", (request) => new URL(request.url).searchParams.get("offset") === "30");
    viewport.show(sentinel(viewport.watched()));
    await waitFor(() => expect(gate.held()).toBe(1));
    await user.click(choice("Breadth", "Humanities"));
    await waitFor(() => expect(courseList()).not.toHaveAttribute("aria-busy"));
    const humanities = rowCodes();
    gate.open();
    await settle();
    expect(rowCodes()).toEqual(humanities);
    expect(rowCodes()).not.toContain(FIRST_LISTED);
  });

  it("says when a page fails, keeps the courses above, and asks again only on Retry (CO-15, BUG-10)", async () => {
    const { user, viewport } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const searches = recordQueries(SEARCH_PATH);
    server.use(
      http.get("*/api/courses/search", ({ request }) => (new URL(request.url).searchParams.get("offset") === "30" ? serverError() : undefined), { once: true }),
    );
    viewport.show(sentinel(viewport.watched()));
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent(/^Couldn’t load more courses\. The server ran into a problem at \d\d:\d\d; the courses above stay\.Retry$/);
    expect(screen.getAllByRole("article")).toHaveLength(30);
    await settle();
    expect(searches).toHaveLength(1);

    // While Retry is on its way the foot says the page is loading, not that it failed.
    const gate = holdRequests("*/api/courses/search");
    await user.click(within(failure).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Loading more courses…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    gate.open();
    await waitFor(() => expect(screen.getAllByRole("article").length).toBeGreaterThan(30));
    expect(searches[1]?.get("offset")).toBe("30");
  });
});

describe("what the list says (CO-16 to CO-18)", () => {
  it("says no courses were found, why, and offers to take each filter off (CO-16)", async () => {
    const { user, router } = await openExplorer({ route: "/app/courses?q=cs+999&breadth=Humanities&min=4" });
    expect(await screen.findByText("No courses found.")).toBeInTheDocument();
    expect(screen.getByText("Nothing matches “cs 999” with Humanities and a 4.0+ rating.")).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent("0 courses · 2 filters");
    expect(screen.getByRole("button", { name: "Remove 4.0+" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Humanities" }));
    await waitFor(() => expect(router.state.location.search).toBe("?q=cs+999&min=4"));
    await user.click(await screen.findByRole("button", { name: "Remove 4.0+" }));
    await waitFor(() => expect(router.state.location.search).toBe("?q=cs+999"));
    expect(await screen.findByText("Nothing matches “cs 999”.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("does not keep saying nothing was found while a new search is on its way", async () => {
    const { user } = await openExplorer({ route: "/app/courses?q=zzzz" });
    expect(await screen.findByText("No courses found.")).toBeInTheDocument();
    const gate = holdRequests("*/api/courses/search");
    await user.clear(searchBox());
    await user.type(searchBox(), "algo");
    expect(await screen.findByText("Loading courses…")).toBeInTheDocument();
    expect(screen.queryByText("No courses found.")).toBeNull();
    gate.open();
    await findRowFor("CS 341");
  });

  it("says a failed first search failed, with Retry, and never that nothing was found (CO-17, BUG-11)", async () => {
    // The list's first search fails; the rail's one-row count of the catalogue is left to answer.
    let failed = false;
    server.use(
      http.get("*/api/courses/search", ({ request }) => {
        if (failed || new URL(request.url).searchParams.get("limit") === "1") return undefined;
        failed = true;
        return serverError();
      }),
    );
    const { user } = await openExplorer();
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent(/^Couldn’t load courses\. The server ran into a problem at \d\d:\d\d\. Your search and filters are kept\.Retry$/);
    expect(screen.queryByText("No courses found.")).toBeNull();
    expect(resultCount()).toHaveTextContent("– courses");
    // While Retry is on its way the list says it is loading, and the failure and its button are gone.
    const gate = holdRequests("*/api/courses/search");
    await user.click(within(failure).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Loading courses…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    gate.open();
    await findRowFor(FIRST_LISTED);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not leave the earlier results under a search that failed (CO-17)", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    server.use(http.get("*/api/courses/search", serverError, { once: true }));
    await user.click(choice("Level", "100+"));
    expect(await screen.findByText(/^Couldn’t load courses\./)).toBeInTheDocument();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    expect(searchBox()).toHaveValue("");
    expect(choice("Level", "100+")).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the earlier results, dimmed and marked busy, until the new ones arrive (CO-18)", async () => {
    const { user } = await openExplorer();
    await findRowFor(FIRST_LISTED);
    const gate = holdRequests("*/api/courses/search");
    await user.click(choice("Breadth", "Humanities"));
    await waitFor(() => expect(courseList()).toHaveAttribute("aria-busy", "true"));
    expect(rowFor(FIRST_LISTED)).toBeInTheDocument();
    expect(rowFor(FIRST_LISTED).parentElement).toHaveClass("opacity-60");
    expect(resultCount()).toHaveTextContent("– courses · 1 filter");
    expect(screen.queryByText("Loading courses…")).toBeNull();
    gate.open();
    await waitFor(() => expect(courseList()).not.toHaveAttribute("aria-busy"));
    expect(screen.queryByRole("article", { name: new RegExp(`^${FIRST_LISTED} `) })).toBeNull();
  });
});

describe("offline (G-26)", () => {
  it("says under its head that it shows courses as they were, above the search", async () => {
    await openExplorer();
    await findRowFor(FIRST_LISTED);
    act(() => onlineManager.setOnline(false));
    onTestFinished(() => act(() => onlineManager.setOnline(true)));
    const strip = await screen.findByText(
      (_, element) => element?.tagName === "P" && /^You’re offline\. Showing courses as they were at \d\d:\d\d\./.test(element.textContent ?? ""),
    );
    const follows = (earlier: Node, later: Node) => Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByRole("heading", { level: 1, name: "Courses" }), strip)).toBe(true);
    expect(follows(strip, searchBox())).toBe(true);
  });
});

describe("the term (CO-36)", () => {
  it("searches the term chosen for the whole app, and the page never changes it", async () => {
    const searches = recordQueries(SEARCH_PATH);
    const selects = recordQueries(/^\/api\/terms\/select$/);
    installFakeViewport();
    const { user, router } = renderWithProviders({ route: "/app/settings" });
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await user.click(within(screen.getByRole("radiogroup", { name: "Academic term" })).getByRole("radio", { name: /^Spring 2027/ }));
    await waitFor(() => expect(selects).toHaveLength(1));
    await act(() => router.navigate("/app/courses?offered=1"));
    await waitFor(() => expect(searches.some((params) => params.get("term") === "1275")).toBe(true));
    expect(searches.filter((params) => params.get("offered_term") === "true").map((params) => params.get("term"))).toEqual(["1275"]);
    expect(await screen.findByText(/Sections · Spring 2027/)).toBeInTheDocument();
    await settle();
    expect(selects).toHaveLength(1);
  });
});
