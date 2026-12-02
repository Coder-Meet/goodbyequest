import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { queryKeys } from "@/api";
import { normalizeSection } from "@/domain/section";
import { notify } from "@/lib/notify";
import { server } from "@/test/server";
import { buildSection } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import { BACKUP, deferred, openSchedule, PLAN_A, pinToday, week } from "./testing/page";
import { DEFAULT_VIEW } from "./lib/view";
import { scheduleAiStore, updateScheduleConversation } from "./stores/scheduleAiStore";
import { scheduleUiStore } from "./stores/scheduleUiStore";

pinToday();
// The whole app renders on a loaded test machine; a page test takes a few seconds.
vi.setConfig({ testTimeout: 20_000 });

/** The query string of every course search sent while the test runs. */
function recordSearches(): URLSearchParams[] {
  const seen: URLSearchParams[] = [];
  const listener = ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/courses/search") seen.push(url.searchParams);
  };
  server.events.on("request:start", listener);
  onTestFinished(() => server.events.removeListener("request:start", listener));
  return seen;
}

/** Records the requests matching a method and a path while the test runs. */
function recordRequests(method: string, path: RegExp): string[] {
  const seen: string[] = [];
  const listener = ({ request }: { request: Request }) => {
    if (request.method === method && path.test(new URL(request.url).pathname)) seen.push(new URL(request.url).pathname);
  };
  server.events.on("request:start", listener);
  onTestFinished(() => server.events.removeListener("request:start", listener));
  return seen;
}

const picker = () => screen.getByRole("button", { name: /^Schedule: / });
/** A toast's sentence: its codes are set in their own spans, so it is matched on the whole text. */
const toast = (text: string) =>
  screen.findByText((_, element) => element?.textContent === text && Array.from(element.children).every((child) => child.textContent !== text));

describe("schedules (SC-01 to SC-15)", () => {
  it("asks for the term’s schedules and keeps the ruled week with a loading line until they come (SC-01)", async () => {
    const hold = deferred();
    const seen: string[] = [];
    server.use(
      http.get("*/api/schedules", async ({ request }) => {
        seen.push(new URL(request.url).search);
        await hold.promise;
        return undefined;
      }),
    );
    renderWithProviders({ route: "/app/schedule" });
    // The first test of a file also waits for the page's chunk to load.
    expect(await screen.findByText("Loading your schedules…")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Your schedule, loading" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("No schedule")).toBeInTheDocument();
    hold.resolve();
    await waitFor(() => expect(picker()).toBeInTheDocument());
    expect(seen).toEqual(["?term=1271"]);
  });

  it("opens a schedule with no dated sections on the term’s first class week, from a sample of the term’s sections (SC-49, lead ruling 13i)", async () => {
    const searches = recordSearches();
    renderWithProviders({ route: "/app/schedule", scenario: "empty" });
    expect(await screen.findByRole("heading", { level: 2, name: "Jan 11 – 15, 2027" })).toBeInTheDocument();
    expect(screen.getByText(/^Week 1 · classes run Jan 11 to /)).toBeInTheDocument();
    // One row of the term's offered courses names the course whose sections give the dates.
    expect(searches.filter((search) => search.get("offered_term") === "true").map((search) => search.get("limit"))).toEqual(["1"]);
  });

  it("dates the term from course sections already loaded, with no request of its own (lead ruling 13i)", async () => {
    const searches = recordSearches();
    const { queryClient, router } = renderWithProviders({ route: "/app/settings", scenario: "empty" });
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    const raw = buildSection({ section_code: "LEC 001", component: "LEC", date_start: "2027-01-18", date_end: "2027-04-12" });
    queryClient.setQueryData(queryKeys.courseSections("CS 341", "1271"), [normalizeSection(raw.id, raw)]);
    await act(() => router.navigate("/app/schedule"));
    expect(await screen.findByRole("heading", { level: 2, name: "Jan 18 – 22, 2027" })).toBeInTheDocument();
    expect(searches.filter((search) => search.get("offered_term") === "true")).toEqual([]);
  });

  it("falls back to the term code’s week, with no week number, when no section of the term carries dates (SC-57)", async () => {
    // A valid answer that names no section, so the page reaches the fallback by knowing nothing, not by an error.
    const sampled: string[] = [];
    server.use(
      http.get("*/api/courses/:courseId/sections", ({ params }) => {
        sampled.push(String(params.courseId));
        return HttpResponse.json({ sections: [], data_age_seconds: null, last_refreshed: null });
      }),
    );
    const errors = vi.spyOn(console, "error");
    renderWithProviders({ route: "/app/schedule", scenario: "empty" });
    expect(await screen.findByText("No courses yet.")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Jan 4 – 8, 2027" })).toBeInTheDocument();
    expect(screen.queryByText(/^Week \d/)).not.toBeInTheDocument();
    expect(sampled).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("gives a new student one schedule named after the term, through the shared single-flight guard (SC-02, SC-03)", async () => {
    // Two tabs and the add flow racing the page are the data layer's tests (api/hooks/schedules.test.tsx, useEnsureDefaultSchedule).
    const posts = recordRequests("POST", /^\/api\/schedules$/);
    const { backend } = renderWithProviders({ route: "/app/schedule", scenario: "empty" });
    await waitFor(() => expect(picker()).toHaveTextContent("Winter 2027"));
    expect(await screen.findByText("No courses yet.")).toBeInTheDocument();
    expect(posts).toEqual(["/api/schedules"]);
    expect(backend.db().account.schedules.map((schedule) => schedule.name)).toEqual(["Winter 2027"]);
  });

  it("opens the address’s schedule, else the remembered one, else the newest (SC-04)", async () => {
    const page = await openSchedule({ route: `/app/schedule?schedule=${BACKUP}` });
    expect(picker()).toHaveTextContent("Backup (mostly online)");
    page.unmount();
    scheduleUiStore.setState({ lastActiveByTerm: { "1271": BACKUP } });
    const again = await openSchedule({ route: "/app/schedule" });
    expect(picker()).toHaveTextContent("Backup (mostly online)");
    again.unmount();
    // Plan A is the demo account's newest schedule.
    scheduleUiStore.setState({ lastActiveByTerm: { "1271": 999 } });
    await openSchedule({ route: "/app/schedule?schedule=abc" });
    expect(picker()).toHaveTextContent("Plan A");
  });

  it("says the list failed in place of the week, with the reason and Retry, busy while it runs, and the picker reads No schedule (SC-05, BUG-11, lead ruling 13g)", async () => {
    let fail = true;
    const hold = deferred();
    server.use(
      http.get("*/api/schedules", async () => {
        if (fail) return new HttpResponse("Internal Server Error", { status: 500 });
        await hold.promise;
        return undefined;
      }),
    );
    const { user } = renderWithProviders({ route: "/app/schedule" });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your schedules didn’t load.");
    expect(alert).toHaveTextContent("They are saved with your account; nothing is lost.");
    expect(screen.getByText("No schedule")).toBeInTheDocument();
    expect(screen.queryByText("No courses yet.")).not.toBeInTheDocument();
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    const busy = within(alert).getByRole("button", { name: "Retry" });
    await waitFor(() => expect(busy).toHaveAttribute("aria-busy", "true"));
    expect(busy).toBeDisabled();
    expect(alert).toHaveTextContent("Your schedules didn’t load.");
    hold.resolve();
    await waitFor(() => expect(picker()).toBeInTheDocument());
  });

  it("lists the term’s schedules as whole rows with their size, switches with one click and closes on Escape (SC-06 to SC-08)", async () => {
    const { user, router } = await openSchedule();
    await user.click(picker());
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Winter 2027")).toBeInTheDocument();
    const rows = within(menu).getAllByRole("menuitemradio");
    expect(rows.map((row) => row.textContent)).toEqual(["Plan A7 sections · 1 conflict", "Backup (mostly online)5 sections"]);
    expect(rows[0]).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    await user.click(picker());
    await user.click(await screen.findByRole("menuitemradio", { name: /Backup/ }));
    await waitFor(() => expect(picker()).toHaveTextContent("Backup (mostly online)"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(router.state.location.search).toBe(`?schedule=${BACKUP}`);
    expect(scheduleUiStore.getState().lastActiveByTerm["1271"]).toBe(BACKUP);
  });

  it("renames in a dialog; a blank or unchanged name sends nothing, and Enter saves (SC-09, SC-14)", async () => {
    const patches = recordRequests("PATCH", /^\/api\/schedules\//);
    const { user, backend } = await openSchedule();
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "Rename Plan A" }));
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Plan A");
    await user.clear(name);
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patches).toEqual([]);

    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "Rename Plan A" }));
    const again = await screen.findByRole("textbox", { name: "Name" });
    await user.clear(again);
    await user.type(again, "Plan B{Enter}");
    expect(await toast("Renamed to Plan B.")).toBeInTheDocument();
    await waitFor(() => expect(picker()).toHaveTextContent("Plan B"));
    expect(backend.db().schedule(PLAN_A)?.name).toBe("Plan B");
  });

  it("creates a schedule, named Schedule 3 when left blank, and opens it (SC-13)", async () => {
    const { user, backend } = await openSchedule();
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "New schedule" }));
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveAttribute("placeholder", "Schedule 3");
    await user.click(screen.getByRole("button", { name: "Create schedule" }));
    expect(await toast("Created Schedule 3.")).toBeInTheDocument();
    await waitFor(() => expect(picker()).toHaveTextContent("Schedule 3"));
    expect(backend.db().account.schedules.map((schedule) => schedule.name)).toContain("Schedule 3");
    expect(await screen.findByText("No courses yet.")).toBeInTheDocument();
  });

  it("counts a schedule made as made, closing the dialog, when neither its answer nor the list can be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let posts = 0;
    server.use(
      // The same backend change in the create answer and in the list read again: a total the schema refuses.
      http.post("*/api/schedules", () => {
        posts += 1;
        return HttpResponse.json({ id: 990, name: "Schedule 3", term: "1271", courses: [], total_credits: "unknown", conflicts: [], warnings: [], commutes: [] });
      }),
      http.get("*/api/schedules", () => (posts > 0 ? HttpResponse.json([{ id: 990, name: "Schedule 3", total_credits: "unknown" }]) : undefined)),
    );
    const { user } = await openSchedule();
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "New schedule" }));
    await user.click(await screen.findByRole("button", { name: "Create schedule" }));
    expect(await toast("Created Schedule 3.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(posts).toBe(1);
  });

  it("asks before deleting, keeps it on Keep, and deletes on confirm, opening the other schedule (SC-11, SC-12)", async () => {
    const { user, backend } = await openSchedule();
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "Delete Plan A" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Plan A?" });
    expect(dialog).toHaveTextContent("Its 7 sections leave this schedule. Your watchlist and your chats are not touched, and Backup (mostly online) stays.");
    await user.click(within(dialog).getByRole("button", { name: "Keep Plan A" }));
    expect(backend.db().schedule(PLAN_A)).toBeDefined();

    act(() => updateScheduleConversation(PLAN_A, { threadId: 9310, draft: "Add CS 135" }));
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "Delete Plan A" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete Plan A" }));
    expect(await toast("Deleted Plan A.")).toBeInTheDocument();
    await waitFor(() => expect(picker()).toHaveTextContent("Backup (mostly online)"));
    expect(backend.db().schedule(PLAN_A)).toBeUndefined();
    // Its conversation and its view go with it: nothing is left under its id.
    expect(scheduleAiStore.getState().bySchedule).not.toHaveProperty(String(PLAN_A));
    expect(scheduleUiStore.getState().views).not.toHaveProperty(String(PLAN_A));
  });

  it("refuses to delete the only schedule (SC-10)", async () => {
    const { user } = await openSchedule({ route: "/app/schedule", scenario: "empty" });
    await waitFor(() => expect(picker()).toHaveTextContent("Winter 2027"));
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "Delete Winter 2027" }));
    expect(await toast("You need at least one schedule.")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows only the new term’s schedules after a term change, even when the old term’s answer comes last (SC-15)", async () => {
    const { user, queryClient } = await openSchedule();
    const slow = deferred();
    let held = 0;
    server.use(
      http.get("*/api/schedules", async ({ request }) => {
        if (new URL(request.url).searchParams.get("term") !== "1271") return undefined;
        held += 1;
        await slow.promise;
        return undefined;
      }),
    );
    // Winter's list is asked for again and held while the student changes term.
    void queryClient.invalidateQueries({ queryKey: queryKeys.scheduleList("1271") });
    await user.click(await screen.findByRole("button", { name: /^Term/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Spring 2027/ }));
    await waitFor(() => expect(picker()).toHaveTextContent("Spring 2027"));
    expect(held).toBeGreaterThan(0);
    slow.resolve();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(picker()).toHaveTextContent("Spring 2027");
    await user.click(picker());
    expect(within(await screen.findByRole("menu")).getAllByRole("menuitemradio")).toHaveLength(1);
  });
});

describe("the week (SC-16 to SC-29)", () => {
  it("opens on the first week of classes before term, Mon to Fri, 08:00 to 19:00, and steps by week, day and month (SC-16, SC-17, SC-18)", async () => {
    const { user } = await openSchedule();
    expect(screen.getByRole("heading", { level: 2, name: "Jan 11 – 15, 2027" })).toBeInTheDocument();
    expect(screen.getByText("Week 1 · classes run Jan 11 to Apr 12")).toBeInTheDocument();
    const heads = within(week()).getAllByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/, { selector: "b" });
    expect(heads.map((head) => head.textContent)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
    expect(within(week()).getByText("08:00")).toBeInTheDocument();
    expect(within(week()).getByText("18:00")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByRole("heading", { level: 2, name: "Jan 18 – 22, 2027" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Day" }));
    expect(screen.getByRole("heading", { level: 2, name: "Mon Jan 18, 2027" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next day" }));
    expect(screen.getByRole("heading", { level: 2, name: "Tue Jan 19, 2027" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Month" }));
    expect(screen.getByRole("heading", { level: 2, name: "January 2027" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("heading", { level: 2, name: "February 2027" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("heading", { level: 2, name: "November 2026" })).toBeInTheDocument();
  });

  it("draws each section once per meeting day with its code and section, conflicts ringed and numbered, tests apart (SC-19 to SC-21, SC-27)", async () => {
    await openSchedule();
    const blocks = within(week()).getAllByRole("button", { name: /, (Mon|Tue|Wed|Thu|Fri) / });
    expect(blocks.map((block) => block.querySelector(".sr-only")?.textContent?.split(",")[0])).toEqual([
      "MATH 135 LEC 001",
      "ECON 101 LEC 002",
      "CS 479 LEC 003",
      "MATH 135 TUT 101",
      "CS 341 LEC 001",
      "MATH 135 LEC 001",
      "ECON 101 LEC 002",
      "CS 479 LEC 003",
      "CS 341 LEC 001",
      "CS 341 TUT 101",
      "MATH 135 LEC 001",
    ]);
    const cs479 = within(week()).getByRole("button", { name: "CS 479 LEC 003, Mon 16:00 to 17:20, 67 of 67 seats taken, full, conflict 01" });
    expect(cs479).toHaveAttribute("data-conflict");
    expect(cs479).toHaveAttribute("data-hatch", "r");
    expect(cs479.querySelector(".sc-blk__code")).toHaveTextContent("CS 479");
    expect(cs479.querySelector(".sc-blk__sec")).toHaveTextContent("LEC 003");
    const tutorial = within(week()).getByRole("button", { name: /^CS 341 TUT 101/ });
    expect(tutorial).toHaveAttribute("data-type", "TUT");
    expect(tutorial).not.toHaveAttribute("data-conflict");
    expect(within(week()).getByText("1 conflict")).toBeInTheDocument();
    expect(within(week()).getByText("01")).toBeInTheDocument();
  });

  it("prints only the lines a block holds once rooms are posted: the room and instructors from 80 minutes, code and section in 50 (owner report 2026-12-01)", async () => {
    await openSchedule({ scenario: "posted" });
    const printed = (name: RegExp) =>
      Array.from(within(week()).getByRole("button", { name }).children)
        .filter((line) => !line.matches(".sr-only, .sc-pop"))
        .map((line) => line.textContent);
    expect(printed(/^ECON 101 LEC 002, Wed/)).toEqual(["ECON 101", "LEC 002", "14:30–15:50", "MC 2066 · Lutz-Alexander Busch, Nafeez Fatima"]);
    expect(printed(/^MATH 135 LEC 001, Wed/)).toEqual(["MATH 135", "LEC 001"]);
    // The halves of conflict 01: one word a line, the code and the section.
    expect(printed(/^CS 479 LEC 003, Mon/)).toEqual(["CS 479", "LEC 003"]);
  });

  it("puts sections with no set time on the shelf, never on a made-up slot (SC-24, SC-25)", async () => {
    await openSchedule();
    const shelf = screen.getByRole("region", { name: "No set time" });
    expect(within(shelf).getByRole("button", { name: "BET 210 LEC 081, Online, 250/250 Full" })).toBeInTheDocument();
    expect(within(week()).queryByRole("button", { name: /^BET 210/ })).not.toBeInTheDocument();
    expect(shelf).toHaveTextContent("Online sections with no meeting time sit on this shelf instead of a made-up slot.");
  });

  it("opens a block’s details: title, section, class, when, dates, where, seats, the course page and Remove (SC-33, SC-34)", async () => {
    const { user } = await openSchedule();
    await user.click(within(week()).getByRole("button", { name: /^CS 341 TUT 101/ }));
    const details = await screen.findByRole("dialog", { name: "CS 341 TUT 101" });
    expect(details).toHaveTextContent("CS 341 Algorithms");
    expect(details).toHaveTextContent("TUT 101 · Tutorial · class 5997");
    expect(details).toHaveTextContent("Fri 10:30–11:20");
    expect(details).toHaveTextContent("Jan 11 – Apr 12, 2027");
    expect(details).toHaveTextContent("Not posted");
    expect(within(details).getByRole("link", { name: "Open CS 341" })).toHaveAttribute("href", "/app/courses/CS%20341");
    expect(within(details).getByRole("button", { name: "Remove TUT 101" })).toBeInTheDocument();
  });

  it("removes a section at once, says so with Undo, and Undo puts it back (SC-35, SC-36)", async () => {
    const success = vi.spyOn(notify, "success");
    const { user, backend } = await openSchedule();
    await user.click(within(week()).getByRole("button", { name: /^CS 341 TUT 101/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove TUT 101" }));
    await waitFor(() => expect(within(week()).queryByRole("button", { name: /^CS 341 TUT 101/ })).not.toBeInTheDocument());
    expect(await toast("Removed CS 341 TUT 101 from Plan A.")).toBeInTheDocument();
    await waitFor(() => expect(backend.db().schedule(PLAN_A)?.courses.some((row) => row.sectionId === 5997)).toBe(false));
    const undo = success.mock.calls.find(([message]) => message === "Removed CS 341 TUT 101 from Plan A.")?.[1]?.action;
    expect(undo?.label).toBe("Undo");
    act(() => undo?.onClick());
    expect(await within(week()).findByRole("button", { name: /^CS 341 TUT 101/ })).toBeInTheDocument();
    expect(await toast("Put CS 341 TUT 101 back in Plan A.")).toBeInTheDocument();
  });

  it("says each of two removes in flight, each with its own Undo (SC-35)", async () => {
    const hold = deferred();
    server.use(
      http.delete("*/api/schedules/:id/courses/:sectionId", async () => {
        await hold.promise;
        return undefined;
      }),
    );
    const success = vi.spyOn(notify, "success");
    const { user } = await openSchedule();
    const removeFromWeek = async (name: RegExp, code: string) => {
      const [block] = within(week()).getAllByRole("button", { name });
      if (block === undefined) throw new Error(`No block for ${String(name)}`);
      await user.click(block);
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: `Remove ${code}` }));
      await waitFor(() => expect(within(week()).queryByRole("button", { name })).not.toBeInTheDocument());
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    };
    await removeFromWeek(/^CS 341 TUT 101/, "TUT 101");
    await removeFromWeek(/^MATH 135 TUT 101/, "TUT 101");
    hold.resolve();
    await waitFor(() =>
      expect(success.mock.calls.filter(([, options]) => options?.action?.label === "Undo").map(([message]) => message).sort()).toEqual([
        "Removed CS 341 TUT 101 from Plan A.",
        "Removed MATH 135 TUT 101 from Plan A.",
      ]),
    );
  });

  it("brings a removed section back with an error when the server refuses (SC-36)", async () => {
    server.use(http.delete("*/api/schedules/:id/courses/:sectionId", () => new HttpResponse("Internal Server Error", { status: 500 })));
    const { user } = await openSchedule();
    await user.click(within(week()).getByRole("button", { name: /^CS 341 TUT 101/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove TUT 101" }));
    expect(await within(week()).findByRole("button", { name: /^CS 341 TUT 101/ })).toBeInTheDocument();
    expect(await toast("Something went wrong on our side. Please try again.")).toBeInTheDocument();
    expect(screen.queryByText(/^Removed CS 341 TUT 101/)).not.toBeInTheDocument();
  });

  it("keeps the chosen hours with Fit off and names the classes outside them, nothing removed; Show all hours fits again (SC-26, SC-29, SC-48)", async () => {
    const { user } = await openSchedule();
    act(() => scheduleUiStore.setState({ views: { [PLAN_A]: { ...DEFAULT_VIEW, fit: false, hours: { from: 8, to: 16 } } } }));
    const notice = (await screen.findByText(/classes are outside/)).closest("[role=status]");
    expect(notice).toHaveTextContent("2 classes are outside 08:00–16:00, the hours you chose.");
    expect(notice).toHaveTextContent("CS 479 LEC 003 (Mon Wed 16:00–17:20) and MATH 135 TUT 101 (Mon 16:00–17:20): 3 meetings, and conflict 01 between them. Nothing is removed from Plan A.");
    expect(screen.getByText("Week 1 · 08:00–16:00")).toBeInTheDocument();
    expect(within(week()).queryByText("16:00")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all hours" }));
    await waitFor(() => expect(screen.queryByText(/classes are outside/)).not.toBeInTheDocument());
    // The grid grows to hold the 16:00–17:20 classes again; the student's own hours stay as chosen.
    expect(within(week()).getByText("17:00")).toBeInTheDocument();
    expect(scheduleUiStore.getState().views[PLAN_A]).toMatchObject({ fit: true, hours: { from: 8, to: 16 } });
  });
});
