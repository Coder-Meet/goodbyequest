import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/api";
import { notify } from "@/lib/notify";
import { buildSection } from "@/test/factories";
import { answerDetail, answerSeats, deferred, failSeats, findLoadedCourse, LOAD_PAGE_CHUNKS_TIMEOUT, loadPageChunks, openCourse, recordRequests, requestsTo, seat } from "./testing/page";

/**
 * The course page's sections and seats (map 2.8 CD-12 to CD-16, CD-27; DESIGN-SPEC f Course, m.7):
 * the grouped table, four rows until the student asks for all, live seats in place of the stored
 * ones with their time and a refresh, the stored counts when live ones are not to be had, and the
 * header's field lighting a section's hours.
 */

const table = () => screen.getByRole("table", { name: "CS 341 sections" });
const sectionRows = () => within(table()).getAllByRole("row").filter((row) => row.hasAttribute("data-class-number"));
const rowFor = (code: string) => within(table()).getByRole("row", { name: new RegExp(`^${code}`) });
const sectionsChapter = () => within(screen.getByRole("main")).getByRole("region", { name: /sections$/ });
/** The page head's freshness line; the sections head repeats it for phones. */
const freshness = () => screen.getAllByRole("status").filter((status) => /seats/i.test(status.textContent ?? ""));

/** CS 341's stored counts in the demo, with LEC 001 (5607) and LEC 002 (5845) changed. */
const LIVE_SEATS = {
  course_id: "CS 341",
  sections: [seat(5607, 80, 81), seat(5845, 81, 81), seat(5891, 57, 81), seat(5945, 70, 81)],
  source: "live",
  data_age_seconds: 4,
  // 15:22 in Toronto.
  last_refreshed: "2026-11-25 20:22:00.000000",
};

beforeAll(loadPageChunks, LOAD_PAGE_CHUNKS_TIMEOUT);

describe("the sections table (CD-12, CD-13)", () => {
  it("counts the sections in its heading and shows the first four until asked for all", async () => {
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    expect(screen.getByRole("heading", { level: 2, name: "9 sections" })).toBeInTheDocument();
    expect(sectionsChapter()).not.toHaveTextContent(/available/);
    expect(sectionRows().map((row) => within(row).getAllByRole("cell")[0]?.textContent)).toEqual(["LEC 001", "LEC 002", "LEC 003", "LEC 004"]);

    await user.click(screen.getByRole("button", { name: "Show all 9" }));
    expect(sectionRows()).toHaveLength(9);
    expect(within(table()).getByText("Tutorials")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show 4" }));
    expect(sectionRows()).toHaveLength(4);
  });

  it("keeps two sections that share a code, one row each (CD-27)", async () => {
    answerDetail({
      sections: [
        buildSection({ id: 5607, section_code: "LEC 001" }),
        buildSection({ id: 5608, section_code: "LEC 001", day_pattern: "MW" }),
      ],
    });
    openCourse();
    await findLoadedCourse("CS 341");
    expect(sectionRows().map((row) => row.getAttribute("data-class-number"))).toEqual(["5607", "5608"]);
  });

  it("names the room with its building when UW has posted them (CD-12)", async () => {
    openCourse("/app/courses/CS%20341", { scenario: "posted" });
    await findLoadedCourse("CS 341");
    expect(rowFor("LEC 001")).toHaveTextContent(/MC 2065 \(Mathematics (&|and) Computer( Building)?\)/);
    expect(rowFor("LEC 001")).toHaveTextContent("Trevor Brown");
  });

  it("says when classes run and what is not posted yet, beside the table", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(sectionsChapter()).toHaveTextContent("Seat counts sit between the dashed rules."));
    expect(sectionsChapter()).toHaveTextContent(
      "Seat counts are at most about 2 minutes old when you open a course. Classes run Jan 11 to Apr 12, 2027. Rooms and instructors for Winter 2027 are not posted yet.",
    );
  });
});

describe("live seats (CD-14 to CD-16)", () => {
  it("asks once, then puts the live counts in place of the stored ones with the time they are from", async () => {
    answerSeats(LIVE_SEATS);
    const requests = recordRequests();
    openCourse();
    await findLoadedCourse("CS 341");

    await waitFor(() => expect(rowFor("LEC 001")).toHaveTextContent("80/81"));
    expect(freshness()[0]).toHaveTextContent("Seats updated 15:22");
    expect(requestsTo(requests, "seats")).toEqual(["GET /api/courses/CS%20341/seats?term=1271"]);
    // A section the live answer does not list keeps its stored count.
    expect(rowFor("LEC 003")).toHaveTextContent("57/81");
  });

  it("offers Watch on a section the live counts show full, and not before (CD-16)", async () => {
    const hold = deferred();
    answerSeats(LIVE_SEATS, hold.promise);
    openCourse();
    await findLoadedCourse("CS 341");
    expect(within(rowFor("LEC 002")).queryByRole("button", { name: "Watch CS 341 LEC 002" })).not.toBeInTheDocument();

    hold.resolve();
    expect(await within(table()).findByRole("button", { name: "Watch CS 341 LEC 002" })).toBeInTheDocument();
    expect(rowFor("LEC 002")).toHaveTextContent("Full");
  });

  it.each([
    { what: "answers from its stored copy", answer: () => answerSeats({ ...LIVE_SEATS, source: "db" }) },
    { what: "fails", answer: failSeats },
  ])("keeps the stored counts, says they are saved, and shows no error when the seats call $what", async ({ answer }) => {
    answer();
    const errors = vi.spyOn(notify, "error");
    openCourse();
    await findLoadedCourse("CS 341");

    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Saved seats, not live"));
    expect(rowFor("LEC 001")).toHaveTextContent("73/81");
    expect(sectionsChapter()).toHaveTextContent("These are the saved seat counts, not live ones, so there are no dashed live rules. Refresh asks UW again.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(errors).not.toHaveBeenCalled();
  });

  it("refreshes on request: the counts stay while it asks, then the new ones and their time (CD-15)", async () => {
    answerSeats(LIVE_SEATS);
    const requests = recordRequests();
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Seats updated 15:22"));

    const hold = deferred();
    answerSeats({ ...LIVE_SEATS, sections: [seat(5607, 81, 81)], last_refreshed: "2026-11-25 20:24:00" }, hold.promise);
    await user.click(screen.getByRole("button", { name: "Refresh seats" }));

    expect(await screen.findByRole("button", { name: "Refreshing seats…" })).toBeDisabled();
    expect(table()).toHaveAttribute("aria-busy", "true");
    expect(rowFor("LEC 001")).toHaveTextContent("80/81");

    hold.resolve();
    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Seats updated 15:24"));
    expect(rowFor("LEC 001")).toHaveTextContent("81/81");
    expect(table()).not.toHaveAttribute("aria-busy");
    expect(requestsTo(requests, "seats")).toHaveLength(2);
  });

  it("keeps the counts and says so once when a refresh fails (CD-15)", async () => {
    answerSeats(LIVE_SEATS);
    const errors = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Seats updated 15:22"));

    failSeats();
    // The sections head's control, as phones have it.
    await user.click(within(sectionsChapter()).getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(errors).toHaveBeenCalledWith("Couldn’t refresh seats. The counts from 15:22 stay.", { codes: ["15:22"] }));
    expect(errors).toHaveBeenCalledTimes(1);
    expect(rowFor("LEC 001")).toHaveTextContent("80/81");
    expect(freshness()[0]).toHaveTextContent("Seats updated 15:22");
  });

  it.each([
    { what: "the stored copy", answer: () => answerSeats({ ...LIVE_SEATS, source: "db" }) },
    { what: "a failed first request", answer: failSeats },
  ])("keeps the saved counts and says so once when a refresh from $what fails, with no time to name (CD-15)", async ({ answer }) => {
    answer();
    const errors = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const requests = recordRequests();
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Saved seats, not live"));

    failSeats();
    await user.click(screen.getByRole("button", { name: "Refresh seats" }));

    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    // No second argument: there is no time on screen to set in mono.
    expect(errors).toHaveBeenCalledWith("Couldn’t refresh seats. The counts on screen stay.");
    expect(requestsTo(requests, "seats")).toHaveLength(2);
    expect(rowFor("LEC 001")).toHaveTextContent("73/81");
    expect(freshness()[0]).toHaveTextContent("Saved seats, not live");
  });

  it("says it is checking while the first answer is out, the stored counts showing meanwhile (CD-14, CD-15)", async () => {
    const first = deferred();
    // A live answer with no time: the backend sends last_refreshed null when it has none.
    answerSeats({ ...LIVE_SEATS, last_refreshed: null }, first.promise);
    const { user } = openCourse();
    await findLoadedCourse("CS 341");

    // The page head's control and the sections head's, as phones have it.
    const checking = await screen.findAllByRole("button", { name: "Checking seats…" });
    expect(checking).toHaveLength(2);
    for (const button of checking) expect(button).toBeDisabled();
    expect(rowFor("LEC 001")).toHaveTextContent("73/81");

    first.resolve();
    await waitFor(() => expect(freshness()[0]).toHaveTextContent(/^Live seats$/));
    expect(rowFor("LEC 001")).toHaveTextContent("80/81");

    const again = deferred();
    answerSeats(LIVE_SEATS, again.promise);
    await user.click(within(sectionsChapter()).getByRole("button", { name: "Refresh" }));
    expect(await within(sectionsChapter()).findByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refreshing seats…" })).toBeDisabled();

    again.resolve();
    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Seats updated 15:22"));
  });

  it("says nothing of a refresh that fails after the student has moved on to another course (CD-15)", async () => {
    answerSeats(LIVE_SEATS);
    const errors = vi.spyOn(notify, "error").mockImplementation(() => undefined);
    const { user, router, queryClient } = openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(freshness()[0]).toHaveTextContent("Seats updated 15:22"));

    const hold = deferred();
    failSeats({ courseId: "CS 341", wait: hold.promise });
    await user.click(screen.getByRole("button", { name: "Refresh seats" }));
    await act(() => router.navigate("/app/courses/MATH%20135"));
    await findLoadedCourse("MATH 135");

    hold.resolve();
    await waitFor(() => expect(queryClient.getQueryState(queryKeys.courseSeats("CS 341", "1271"))?.fetchStatus).toBe("idle"));
    // The refresh's own continuation runs after the query settles.
    await act(() => Promise.resolve());
    expect(errors).not.toHaveBeenCalled();
  });

  it("asks once for each course when the student goes from one to the next (BUG-37)", async () => {
    const requests = recordRequests();
    const { router } = openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(requestsTo(requests, "seats")).toHaveLength(1));

    await act(() => router.navigate("/app/courses/MATH%20135"));
    await findLoadedCourse("MATH 135");
    await waitFor(() => expect(freshness()[0]).toHaveTextContent(/Seats updated/));
    expect(requestsTo(requests, "seats")).toEqual(["GET /api/courses/CS%20341/seats?term=1271", "GET /api/courses/MATH%20135/seats?term=1271"]);
  });

  it("is not asked for a course with no sections in the term (CD-10)", async () => {
    answerDetail({ sections: [] });
    const requests = recordRequests();
    openCourse();
    await findLoadedCourse("CS 341");
    expect(requestsTo(requests, "seats")).toEqual([]);
  });
});

describe("the header’s meeting field", () => {
  /** The class numbers each lit cell stands for, by how strongly it is drawn. */
  const fieldCells = (tone: "full" | "dim" | "faint") => document.querySelectorAll(`.cd-field rect[data-tone="${tone}"]`).length;

  it("draws the student’s planned sections solid and the rest dimmed, and lights a section’s hours when it is pointed at", async () => {
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    // The demo student's plan holds LEC 001 (Tue Thu 10:00–11:20: 3 half hours on 2 days) and
    // TUT 101 (Fri 10:30–11:20: 2 half hours).
    expect(fieldCells("full")).toBe(8);
    expect(fieldCells("dim")).toBeGreaterThan(0);

    // LEC 003 meets Tue Thu 13:00–14:20: 3 half hours on 2 days.
    await user.hover(rowFor("LEC 003"));
    expect(fieldCells("full")).toBe(6);
    expect(fieldCells("dim")).toBe(0);
    expect(fieldCells("faint")).toBeGreaterThan(0);

    await user.unhover(table());
    expect(fieldCells("faint")).toBe(0);
    expect(fieldCells("dim")).toBeGreaterThan(0);
  });

  it("draws a half hour solid when a planned section meets in it, though an unplanned one meets there too", async () => {
    /** The tone of the field's cell for `day` at `hour` (11.5 is 11:30); cells run Monday to Friday, row by row. */
    const toneAt = (day: "Mon" | "Tue" | "Wed" | "Thu" | "Fri", hour: number) => {
      const index = (hour - 8) * 2 * 5 + ["Mon", "Tue", "Wed", "Thu", "Fri"].indexOf(day);
      return document.querySelectorAll(".cd-field rect")[index]?.getAttribute("data-tone");
    };
    answerDetail({
      sections: [
        // In the demo student's plan (Plan A's LEC 001, at another time here).
        buildSection({ id: 5607, section_code: "LEC 001", component: "LEC", day_pattern: "TTh", start_time: "11:30", end_time: "12:50" }),
        buildSection({ id: 5950, section_code: "TUT 102", component: "TUT", day_pattern: "TTh", start_time: "12:00", end_time: "13:20" }),
      ],
    });
    openCourse();
    await findLoadedCourse("CS 341");

    for (const day of ["Tue", "Thu"] as const) {
      expect(toneAt(day, 11.5), `${day} 11:30, LEC 001 alone`).toBe("full");
      expect(toneAt(day, 12), `${day} 12:00, both`).toBe("full");
      expect(toneAt(day, 12.5), `${day} 12:30, both`).toBe("full");
      expect(toneAt(day, 13), `${day} 13:00, TUT 102 alone`).toBe("dim");
      expect(toneAt(day, 13.5), `${day} 13:30, neither`).toBeNull();
    }
    expect(fieldCells("full")).toBe(6);
    expect(fieldCells("dim")).toBe(2);
  });

  it("lights a section’s hours when the keyboard reaches its row", async () => {
    openCourse("/app/courses/CS%20341", { scenario: "empty" });
    await findLoadedCourse("CS 341");
    expect(fieldCells("dim")).toBe(0);

    within(rowFor("LEC 001")).getByRole("button", { name: "Add CS 341 LEC 001 to a schedule" }).focus();
    await waitFor(() => expect(fieldCells("faint")).toBeGreaterThan(0));
    expect(fieldCells("full")).toBe(6);
  });
});
