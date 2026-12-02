import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished } from "vitest";
import math135 from "@/demo/fixtures/public/course-math-135-base.json";
import { server } from "@/test/server";
import { findRowFor, holdRequests, openExplorer, preloadExplorer, recordQueries, rowFor, SECTIONS_PATH } from "./testing/explorer";

preloadExplorer();

/** A section as `GET /api/courses/{id}/sections` sends it for Winter 2027. */
function rawSection(id: number, change: Record<string, unknown> = {}) {
  return {
    id,
    course_id: "CS 341",
    section_code: "LEC 001",
    professor: "TBA",
    day_pattern: "TTh",
    start_time: "10:00",
    end_time: "11:20",
    location: "UW U",
    seats_current: 40,
    seats_capacity: 80,
    is_closed: false,
    building: null,
    building_name: null,
    date_start: "2027-01-11",
    date_end: "2027-04-12",
    ...change,
  };
}

function answerSections(courseId: string, sections: unknown[]) {
  server.use(
    http.get("*/api/courses/:courseId/sections", ({ params }) =>
      params.courseId === courseId ? HttpResponse.json({ sections, data_age_seconds: sections.length === 0 ? null : 12, last_refreshed: null }) : undefined,
    ),
  );
}

/** Long enough for a request that is coming to have been made. */
const settle = (ms = 600) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const sectionRows = (row: HTMLElement) => row.querySelectorAll("[data-class-number]");
const sectionRow = (row: HTMLElement, classNumber: number) => {
  const found = row.querySelector<HTMLElement>(`[data-class-number="${classNumber}"]`);
  if (found === null) throw new Error(`No section row ${classNumber}.`);
  return found;
};

/** Opens the explorer on one course and brings its row into view. */
async function openOn(courseId: string, options: Parameters<typeof openExplorer>[0] = {}) {
  const page = await openExplorer({ route: `/app/courses?q=${encodeURIComponent(courseId)}`, ...options });
  const row = await findRowFor(courseId);
  page.viewport.show(row);
  return { ...page, row };
}

/** Every path of a sections request from now on. */
function recordSectionPaths(): string[] {
  const paths: string[] = [];
  const record = ({ request }: { request: Request }) => {
    const { pathname } = new URL(request.url);
    if (SECTIONS_PATH.test(pathname)) paths.push(decodeURIComponent(pathname));
  };
  server.events.on("request:start", record);
  onTestFinished(() => {
    server.events.removeListener("request:start", record);
  });
  return paths;
}

describe("sections in view (CO-24, CO-25, BUG-53)", () => {
  it("asks for a course’s sections once it has been in view for 300 ms, for the term, and not again while they are fresh (CO-24)", async () => {
    const queries = recordQueries(SECTIONS_PATH);
    const { viewport } = await openExplorer({ route: "/app/courses?q=CS%20341" });
    const row = await findRowFor("CS 341");
    expect(within(row).getByText("Loading sections…")).toBeInTheDocument();
    viewport.show(row);
    await settle(150);
    expect(queries).toHaveLength(0);
    await waitFor(() => expect(row).toHaveTextContent(/Open\s*4 of 4 lectures/));
    expect(queries.map((params) => params.get("term"))).toEqual(["1271"]);

    viewport.hide(row);
    viewport.show(row);
    await settle();
    expect(queries).toHaveLength(1);
  });

  it("never has more than four section requests out at once, and a row scrolled past in under 300 ms asks for nothing (CO-25)", async () => {
    const paths = recordSectionPaths();
    const { viewport } = await openExplorer();
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(30));
    const rows = screen.getAllByRole("article");
    const gate = holdRequests("*/api/courses/:courseId/sections");
    viewport.show(...rows.slice(0, 10));
    await waitFor(() => expect(gate.held()).toBe(4));
    await settle();
    expect(gate.mostAtOnce()).toBe(4);

    const passing = rows[20];
    if (passing === undefined) throw new Error("The list has fewer than 21 rows.");
    viewport.show(passing);
    viewport.hide(passing);
    gate.open();
    await waitFor(() => expect(paths).toHaveLength(10));
    await settle();
    expect(paths).toHaveLength(10);
    expect(gate.mostAtOnce()).toBe(4);
    expect(new Set(paths).size).toBe(10);
  });
});

describe("what a row says about its sections", () => {
  it("says its sections are paused while offline, not loading, and loads them once back (G-26)", async () => {
    const { viewport } = await openExplorer({ route: "/app/courses?q=CS%20341" });
    const row = await findRowFor("CS 341");
    act(() => onlineManager.setOnline(false));
    onTestFinished(() => act(() => onlineManager.setOnline(true)));
    viewport.show(row);
    expect(await within(row).findByText("Sections paused while offline")).toBeInTheDocument();
    expect(within(row).queryByText("Loading sections…")).toBeNull();
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(row).toHaveTextContent(/Open\s*4 of 4 lectures/));
  });

  it("says Couldn’t load sections with Retry when they fail, never that the course is not offered (CO-26, BUG-11)", async () => {
    server.use(http.get("*/api/courses/:courseId/sections", () => new HttpResponse("Internal Server Error", { status: 500 }), { once: true }));
    const { user, row } = await openOn("CS 341");
    expect(await within(row).findByText("Couldn’t load sections")).toBeInTheDocument();
    expect(row).not.toHaveTextContent("Not offered");
    await user.click(within(row).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(row).toHaveTextContent(/Open\s*4 of 4 lectures/));
  });

  it("says a course with no sections this term is not offered in it, with nothing to add or watch (CO-27)", async () => {
    answerSections("MATH 135", []);
    const { row } = await openOn("MATH 135");
    await waitFor(() => expect(row).toHaveTextContent("Not offered in Winter 2027"));
    expect(within(row).queryByRole("table")).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Show/ })).toBeNull();
    expect(within(row).queryByRole("button", { name: /Schedule|Watch/ })).toBeNull();
  });

  it("counts seats on the main type, so full lectures read full whatever the test (CO-32)", async () => {
    const { row } = await openOn("CS 479");
    await waitFor(() => expect(row).toHaveTextContent(/Full\s*all 3 lectures/));
  });

  it("has when the course meets, in words, ready to take the description’s place on hover or focus", async () => {
    const { row } = await openOn("CS 479");
    const meets = await within(row).findByText("Lectures Mon Wed, 10:00 to 17:20 · Test Tue 19:00–20:50");
    expect(meets).toHaveClass("opacity-0", "group-ui-hover:opacity-100", "group-has-[:focus-visible]:opacity-100");
    expect(within(row).getByText(/^An introduction to neural network methods/)).toHaveClass("group-ui-hover:opacity-0");
  });

  it("keeps the description on hover for a course with no sections to describe", async () => {
    answerSections("CS 479", []);
    const { row } = await openOn("CS 479");
    await waitFor(() => expect(row).toHaveTextContent("Not offered in Winter 2027"));
    expect(within(row).getByText(/^An introduction to neural network methods/)).not.toHaveClass("group-ui-hover:opacity-0");
  });

  it("gives a course’s only section its own numbers", async () => {
    const { row } = await openOn("HEALTH 105");
    await waitFor(() => expect(row).toHaveTextContent(/Open\s*245\/300\s*245 of 300 seats taken/));
  });

  it("shows two section rows and Show all, all of them once opened, and keeps that per course across searches (CO-28)", async () => {
    const { user, row, viewport } = await openOn("MATH 135");
    const showAll = await within(row).findByRole("button", { name: "Show all 6" });
    expect(sectionRows(row)).toHaveLength(2);
    expect(showAll).toHaveAttribute("aria-expanded", "false");
    await user.click(showAll);
    expect(sectionRows(row)).toHaveLength(6);
    expect(within(row).getByRole("button", { name: "Show 2" })).toHaveAttribute("aria-expanded", "true");

    const box = screen.getByRole("searchbox", { name: "Search courses" });
    await user.clear(box);
    await user.type(box, "CS 341");
    await findRowFor("CS 341");
    await user.clear(box);
    await user.type(box, "MATH 135");
    const again = await findRowFor("MATH 135");
    viewport.show(again);
    expect(await within(again).findByRole("button", { name: "Show 2" })).toBeInTheDocument();
    expect(sectionRows(again)).toHaveLength(6);
  });
});

describe("the sections themselves", () => {
  it("print each section’s type, class number, days and time, what is not posted, seats and status (CO-29, CO-32)", async () => {
    const { row } = await openOn("CS 479");
    await within(row).findByRole("table", { name: "CS 479 sections" });
    const first = row.querySelector('[data-class-number="6073"]');
    expect(first).not.toBeNull();
    expect(first).toHaveTextContent("LEC 001");
    expect(first).toHaveTextContent("6073");
    expect(first).toHaveTextContent("Mon Wed");
    expect(first).toHaveTextContent("10:00–11:20");
    expect(first).toHaveTextContent("Not posted");
    expect(first).toHaveTextContent("68 of 68 seats taken");
    expect(first).toHaveTextContent("Full");
  });

  it("watches a full section for the selected term from its row, and then reads Watching (CO-33 to CO-36)", async () => {
    const posted: unknown[] = [];
    server.use(
      http.post("*/api/watchlist", async ({ request }) => {
        posted.push(await request.clone().json());
        return undefined;
      }),
    );
    const { user, row } = await openOn("CS 479");
    const first = await waitFor(() => {
      const element = row.querySelector<HTMLElement>('[data-class-number="6073"]');
      if (element === null) throw new Error("No row for class 6073 yet.");
      return element;
    });
    // Every row has its schedule action: add it, or take it out of the plan it is in (CO-33).
    expect(within(first).getByRole("button", { name: /^(Add CS 479 LEC 001 to a schedule|Remove CS 479 LEC 001 from )/ })).toBeInTheDocument();
    await user.click(await within(first).findByRole("button", { name: /^Watch/ }));
    await waitFor(() => expect(within(first).getByRole("link", { name: /on your watchlist/ })).toBeInTheDocument());
    expect(posted).toEqual([{ section_id: 6073, course_id: "CS 479", term_code: "1271" }]);
  });

  it("reads 0/0 as Seats N/A with no Watch, and shows two sections that share a code (CO-31, CO-37)", async () => {
    answerSections("CS 341", [rawSection(9001, { seats_current: 0, seats_capacity: 0 }), rawSection(9002, { seats_current: 80, seats_capacity: 80 })]);
    const { row } = await openOn("CS 341");
    await within(row).findByRole("table", { name: "CS 341 sections" });
    const unknown = sectionRow(row, 9001);
    const full = sectionRow(row, 9002);
    expect(unknown).toHaveTextContent("Seats N/A");
    expect(within(unknown).queryByRole("button", { name: /^Watch/ })).toBeNull();
    expect(full).toHaveTextContent("LEC 001");
    expect(await within(full).findByRole("button", { name: /^Watch/ })).toBeInTheDocument();
  });

  it("draws the older numeric section codes without inventing a type (CO-30)", async () => {
    const { row } = await openOn("CS 341", { scenario: "sparse" });
    await within(row).findByRole("table", { name: "CS 341 sections" });
    expect(row).toHaveTextContent(/Sec \d+/);
    expect(row).not.toHaveTextContent(/null/);
    expect(row).toHaveTextContent(/of \d+ sections/);
  });
});

describe("the course itself (CO-20 to CO-23)", () => {
  it("prints the code, the title, a description, the three ratings by name with a word, and the reviews (CO-20 to CO-22, BUG-62)", async () => {
    const { row } = await openOn("MATH 135");
    expect(within(row).getByRole("heading", { level: 2 })).toHaveTextContent("MATH 135 Algebra for Honours Mathematics");
    expect(row).toHaveTextContent("An introduction to the language of mathematics");
    expect(within(row).getAllByText("Liked 3.9 of 5 · Mixed")).not.toHaveLength(0);
    expect(within(row).getAllByText("Easy 2.2 of 5 · On the hard side")).not.toHaveLength(0);
    expect(within(row).getAllByText("Useful 4.2 of 5 · Very useful")).not.toHaveLength(0);
    expect(row).toHaveTextContent("1,835 UW Flow reviews");
    expect(row).not.toHaveTextContent(/Prof/);
    expect(row).not.toHaveTextContent(/credit/);
  });

  it("prints credits when the catalogue has them (CO-20)", async () => {
    server.use(http.get("*/api/courses/search", () => HttpResponse.json({ results: [{ ...math135, credits: 0.5, sections: [] }], total: 1 })));
    const { row } = await openOn("MATH 135");
    expect(within(row).getByRole("heading", { level: 2 })).toHaveTextContent("Algebra for Honours Mathematics0.5 credits");
  });

  it("makes the title a real link to the course, one stop for the keyboard (CO-23, BUG-40)", async () => {
    const { user, router, row } = await openOn("CS 341");
    const link = within(row).getByRole("link", { name: "CS 341 Algorithms" });
    expect(link).toHaveAttribute("href", "/app/courses/CS%20341");
    link.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses/CS%20341"));
  });

  it("comes back from a course with the same results and the same courses open, without searching again (CO-19)", async () => {
    const { user, router, row } = await openOn("MATH 135");
    await user.click(await within(row).findByRole("button", { name: "Show all 6" }));
    const searches = recordQueries(/^\/api\/courses\/search$/);
    await user.click(within(row).getByRole("link", { name: /^MATH 135/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses/MATH%20135"));
    await act(() => router.navigate(-1));
    const back = await findRowFor("MATH 135");
    expect(within(back).getByRole("button", { name: "Show 2" })).toBeInTheDocument();
    expect(sectionRows(back)).toHaveLength(6);
    expect(screen.getByRole("searchbox", { name: "Search courses" })).toHaveValue("MATH 135");
    expect(searches).toHaveLength(0);
    expect(rowFor("MATH 135")).toBe(back);
  });
});
