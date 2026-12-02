import { act, screen, waitFor, within } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { DEMO_USER } from "@/demo/demoSession";
import { notify } from "@/lib/notify";
import { buildWatchlistItem } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";

const WATCHLIST = "/app/watchlist";
const WINTER = "1271";
const SPRING = "1275";

async function openWatchlist(options: Parameters<typeof renderWithProviders>[0] = {}) {
  const page = renderWithProviders({ route: WATCHLIST, ...options });
  await screen.findByRole("heading", { level: 1, name: "Watchlist" });
  return page;
}

const main = () => screen.getByRole("main");

/** The margin's "4 of 5 slots". */
const slotLine = () => within(main()).getByText("of", { exact: true }).parentElement;

/** The page's own head (the shell has a header of its own). */
function pageHead(): HTMLElement {
  const head = main().querySelector("header");
  if (head === null) throw new Error("The page has no head.");
  return head;
}

/**
 * The page's toasts, read where it calls them: a sentence with a code in it is split into parts on
 * screen, and Sonner's own buttons are not what is under test. The toasts still show.
 */
function spyOnToasts() {
  const success = vi.spyOn(notify, "success");
  const error = vi.spyOn(notify, "error");
  onTestFinished(() => {
    success.mockRestore();
    error.mockRestore();
  });
  return { success, error };
}
const table = () => within(main()).getByRole("table", { name: /^Watched sections/ });

/**
 * A watched section's row, found through its remove button, whose name is the section's. `hidden`
 * finds it under an open dialog, which hides the page from assistive tech.
 */
function rowOf(name: string, { hidden = false } = {}): HTMLElement {
  const row = within(main()).getByRole("button", { name: `Stop watching ${name}`, hidden }).closest('[role="row"]');
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${name}.`);
  return row;
}

/** The rows in the order shown, each as its course code and section, group heads as "# Full 2". */
function rowsShown(): string[] {
  return within(table())
    .getAllByRole("row")
    .slice(1)
    .map((row) => {
      const remove = within(row).queryByRole("button", { name: /^Stop watching / });
      return remove === null ? `# ${row.textContent ?? ""}` : (remove.getAttribute("aria-label") ?? "").replace("Stop watching ", "");
    });
}

/** Every request the app sends while the test runs, as "GET /api/watchlist?term=1271". */
function recordRequests(): string[] {
  const requests: string[] = [];
  const record = ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
  };
  server.events.on("request:start", record);
  onTestFinished(() => {
    server.events.removeListener("request:start", record);
  });
  return requests;
}

/** The JSON bodies the app sends to a path. */
function recordBodies(path: RegExp): unknown[] {
  const bodies: unknown[] = [];
  const record = ({ request }: { request: Request }) => {
    if (request.method !== "GET" && path.test(new URL(request.url).pathname)) {
      void request
        .clone()
        .text()
        .then((text) => bodies.push(text === "" ? null : JSON.parse(text)));
    }
  };
  server.events.on("request:start", record);
  onTestFinished(() => {
    server.events.removeListener("request:start", record);
  });
  return bodies;
}

/** A promise the test settles by hand, to hold a request in flight. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** Holds GET /api/watchlist until the gate opens, then lets the demo backend answer it. */
function holdWatchlistReads(): () => void {
  const held = gate();
  server.use(
    http.get("*/api/watchlist", async () => {
      await held.promise;
    }),
  );
  return held.open;
}

/** A live answer from GET /api/courses/{id}/seats, read by UW at `at`. */
function liveSeats(courseId: string, at: Date, seats: readonly [classNumber: number, enrolled: number, capacity: number][]) {
  return HttpResponse.json({
    course_id: courseId,
    sections: seats.map(([classNumber, enrolled, capacity]) => ({
      class_number: classNumber,
      enrolled,
      capacity,
      waitlist: 0,
      waitlist_capacity: 0,
      is_closed: enrolled >= capacity,
    })),
    source: "live",
    data_age_seconds: 0,
    last_refreshed: at.toISOString(),
  });
}

/** The server's answer when UW could not be asked: its stored copy, which adds nothing. */
const storedSeats = (courseId: string) =>
  HttpResponse.json({ course_id: courseId, sections: [], source: "db", data_age_seconds: null, last_refreshed: null });

/** A whole minute some time before now, so it is the oldest time on the page and prints as itself. */
function minutesAgo(minutes: number): Date {
  const at = new Date(Date.now() - minutes * 60_000);
  at.setSeconds(0, 0);
  return at;
}

const clock = (at: Date) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

/** The live-seat reads the page sends, as "GET /api/courses/CS%20341/seats?term=1271". */
const seatReads = (requests: readonly string[]) => requests.filter((request) => /^GET \/api\/courses\/[^/]+\/seats\?/.test(request));

/** The demo's four watched sections, newest first, with their alerts (`fixtures/authed/watchlist.json`). */
const BET = "BET 210 LEC 081";
const MATH = "MATH 135 LEC 081";
const CS341 = "CS 341 LEC 001";
const CS479 = "CS 479 LEC 003";

describe("Watchlist: the list (WL-01 to WL-05, WL-08, WL-09, WL-20)", () => {
  it("asks for the selected term’s list and says it is loading, with no count yet, until it answers (WL-01, WL-03)", async () => {
    const requests = recordRequests();
    const release = holdWatchlistReads();
    await openWatchlist();

    expect(await within(main()).findByText("Loading your watchlist…")).toBeInTheDocument();
    expect(slotLine()).toHaveTextContent("– of 5 slots");
    // Not read out: the loading line says what is happening.
    expect(slotLine()).toHaveAttribute("aria-hidden", "true");
    expect(main()).not.toHaveTextContent(/\b0 ?\/ ?5\b|\b0 of 5\b/);
    expect(pageHead()).toHaveTextContent("Seats –");
    expect(requests).toContain(`GET /api/watchlist?term=${WINTER}`);

    release();
    expect(await screen.findByRole("table", { name: "Watched sections, Winter 2027" })).toBeInTheDocument();
    expect(within(main()).queryByText("Loading your watchlist…")).toBeNull();
  });

  it("counts the term’s slots, says the limit is per term and which term it shows, with a link to change it (WL-02 to WL-05)", async () => {
    await openWatchlist();
    await screen.findByRole("table");
    await waitFor(() => expect(pageHead()).toHaveTextContent(/^Watchlist4\/5Winter 2027Seats updated \d\d:\d\dRefresh seats$/));
    expect(slotLine()).toHaveTextContent("4 of 5 slots");
    expect(within(main()).getByText(/^Up to 5 sections per term\./)).toBeInTheDocument();
    expect(within(main()).getByText(/^Showing Winter 2027\./)).toHaveTextContent(
      "Showing Winter 2027. Alerts stay on for every term you set them in. Change term",
    );
    expect(within(main()).getByRole("link", { name: "Change term" })).toHaveAttribute("href", "/app/settings#term");
    expect(main()).not.toHaveTextContent(/only trigger for your active term|experimental/i);
  });

  it("puts full sections first, then nearly full and open, each under its own head and in the server’s order (WL-08)", async () => {
    await openWatchlist();
    await screen.findByRole("table");
    expect(rowsShown()).toEqual(["# Full2", BET, CS479, "# Nearly full1", CS341, "# Open1", MATH]);
  });

  it("prints each row’s course, section, title, meeting, seats, status and when UW gave the seats (WL-09, WL-20)", async () => {
    await openWatchlist();
    await screen.findByRole("table");
    await waitFor(() => expect(rowOf(CS479)).toHaveTextContent(/Fullat \d\d:\d\d/));

    const cs479 = within(rowOf(CS479));
    expect(cs479.getByRole("link", { name: "CS 479" })).toHaveAttribute("href", "/app/courses/CS%20479");
    expect(cs479.getByText("LEC 003")).toBeInTheDocument();
    expect(cs479.getByRole("link", { name: "Neural Networks" })).toHaveAttribute("href", "/app/courses/CS%20479");
    expect(rowOf(CS479)).toHaveTextContent("Mon Wed 16:00–17:20 · Room, instructor TBA");
    expect(cs479.getByText("67 of 67 seats taken")).toBeInTheDocument();
    expect(rowOf(CS479)).not.toHaveTextContent(/open/);

    expect(rowOf(BET)).toHaveTextContent("Online · Instructor TBA");
    // The meeting line is 12px, and so is the time in it (watchlist.html `.small .num`, DESIGN-SPEC `.line12`).
    const time = cs479.getByText("16:00–17:20");
    expect(time).toHaveClass("font-mono", "text-small");
    expect(time).not.toHaveClass("text-data");
    expect(cs479.getByText(/Room, instructor TBA/)).toHaveClass("text-small");
    expect(rowOf(CS341)).toHaveTextContent(/Nearly full/);
    expect(rowOf(CS341)).toHaveTextContent(/\d+ open/);
    expect(rowOf(MATH)).toHaveTextContent(/\d+ open/);
  });

  it("reads 0/0 seats as N/A and Unknown, never Available, and says when the term no longer lists the section (WL-10, WL-11, BUG-47)", async () => {
    server.use(
      http.get("*/api/watchlist", () =>
        HttpResponse.json([
          buildWatchlistItem({ id: 1, section_id: 4904, course_id: "BET 210", section_code: null, day_pattern: null, start_time: null, end_time: null, location: "TBA", seats_current: 0, seats_capacity: 0, status: "available" }),
          buildWatchlistItem({ id: 2, section_code: "LEC 001", seats_current: 127, seats_capacity: 125, status: "full" }),
        ]),
      ),
      // UW has no live numbers for either: the rows are the stored copy.
      http.get("*/api/courses/:courseId/seats", ({ params }) => storedSeats(String(params.courseId))),
    );
    await openWatchlist();
    await screen.findByRole("table");
    const gone = rowOf("BET 210 Class 4904");
    expect(gone).toHaveTextContent("N/A");
    expect(gone).toHaveTextContent("Unknown");
    expect(gone).toHaveTextContent("Not in UW’s Winter 2027 data any more.");
    expect(gone).not.toHaveTextContent(/Available|Open/);
    expect(rowsShown()[0]).toBe("# Full1");
    expect(rowsShown()).toContain("# Seats unknown1");

    // Over-enrolled: the raw numbers, Full, and no open count.
    const over = rowOf(CS341);
    expect(within(over).getByText("127 of 125 seats taken")).toBeInTheDocument();
    expect(over).toHaveTextContent("Full");
    expect(over).not.toHaveTextContent(/open/);
    await waitFor(() => expect(over).toHaveTextContent("Fullsaved, not live"));
    // A row with no count says Unknown and nothing about where a count came from.
    expect(gone).not.toHaveTextContent(/saved|checking|at \d/);
  });

  it("says when the account’s alerts are emailed, to the address it signs in with", async () => {
    await openWatchlist();
    await screen.findByRole("table");
    expect(within(main()).getByText(/^Notify me turns an alert on for a full section\./)).toHaveTextContent(
      `Notify me turns an alert on for a full section. We email you once at ${DEMO_USER.email}, when UW’s data shows an open seat; then the row says Emailed with the date, and you can turn it on again.`,
    );
  });
});

describe("Watchlist: empty, failed and full (WL-06, WL-07, BUG-11)", () => {
  it("says the list is empty, how sections get onto it, and leads to the courses (WL-06)", async () => {
    await openWatchlist({ scenario: "empty" });
    expect(await within(main()).findByText("Your watchlist is empty.")).toBeInTheDocument();
    expect(within(main()).getByText(/^Full sections get a Watch button on their course page\./)).toBeInTheDocument();
    expect(within(main()).getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/app/courses");
    expect(slotLine()).toHaveTextContent("0 of 5 slots");
    // Nothing to refresh, and the faded example row is not read out.
    expect(within(main()).queryByRole("button", { name: "Refresh seats" })).toBeNull();
    expect(within(main()).queryByRole("table")).toBeNull();
  });

  it("shows a failed load in place with Retry, never the empty state, keeps it with Retry busy while it runs, and recovers (WL-07, BUG-11, lead ruling 13g)", async () => {
    let fail = true;
    const held = gate();
    server.use(
      http.get("*/api/watchlist", async () => {
        if (fail) return new HttpResponse("Internal Server Error", { status: 500 });
        await held.promise;
        return undefined;
      }),
    );
    const { user } = await openWatchlist();
    const alert = await within(main()).findByRole("alert");
    expect(alert).toHaveTextContent(
      "Couldn’t load your watchlist. Something went wrong on our side. Please try again. Your alerts are still on: they are checked whether or not this page is open.",
    );
    expect(main()).not.toHaveTextContent(/watchlist is empty/i);
    expect(slotLine()).toHaveTextContent("– of 5 slots");

    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    const busy = within(alert).getByRole("button", { name: "Retry" });
    await waitFor(() => expect(busy).toHaveAttribute("aria-busy", "true"));
    expect(busy).toBeDisabled();
    expect(alert).toBeInTheDocument();
    held.open();
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(within(main()).queryByRole("alert")).toBeNull();
  });

  it("at 5 of 5 says no slot is left and what to do (5 per term)", async () => {
    const page = renderWithProviders({ route: WATCHLIST });
    page.backend.db().account.watchlist.unshift({ id: 300, sectionId: 6073, courseId: "CS 479", term: WINTER, notifyEnabled: false, lastNotifiedAt: null, createdAt: Number.MAX_SAFE_INTEGER });
    await screen.findByRole("table");
    expect(slotLine()).toHaveTextContent("5 of 5 slots");
    expect(within(main()).getByText("No slots left")).toBeInTheDocument();
    expect(within(main()).getByText(/^Up to 5 sections per term\./)).toHaveTextContent("Up to 5 sections per term. All 5 are used for Winter 2027.");
    expect(within(main()).getByText(/^To watch another Winter 2027 section/).parentElement).toHaveTextContent(
      "5 of 5. To watch another Winter 2027 section, stop watching one of these first. Until then, Watch buttons on course pages say why they are off.",
    );
    expect(within(rowOf("CS 479 LEC 001")).getByRole("button", { name: "Notify me when a seat opens in CS 479 LEC 001" })).toBeEnabled();
  });
});

describe("Watchlist: alerts (WL-12 to WL-15, BUG-17, BUG-46)", () => {
  it("shows every row’s real alert in three distinct states, and offers arming only on full sections (WL-12, WL-13, BUG-17)", async () => {
    await openWatchlist();
    await screen.findByRole("table");
    expect(rowOf(BET)).toHaveTextContent("Alert on·Turn off");
    expect(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` })).toBeEnabled();
    // Armed on a section with room: still on, still switchable, and honest about when it emails.
    expect(rowOf(MATH)).toHaveTextContent("Alert on·Turn offOpen now: the email goes out on the next check, within about a minute.");
    expect(rowOf(CS479)).toHaveTextContent("Emailed 12 Nov·Turn on again");
    expect(rowOf(CS341)).toHaveTextContent("Alerts are for full sections");
    expect(within(rowOf(CS341)).queryByRole("button", { name: /Notify me/ })).toBeNull();
    expect(main()).not.toHaveTextContent(/Notifying|Re-enable|Sent ·/);
  });

  it("turns an alert on at once, sending one request however often it is clicked, and keeps the keyboard there (WL-14, WL-15, BUG-46)", async () => {
    const bodies = recordBodies(/^\/api\/watchlist\/219\/notify$/);
    const toasts = spyOnToasts();
    const held = gate();
    server.use(
      http.post("*/api/watchlist/:itemId/notify", async () => {
        await held.promise;
      }),
    );
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    const turnOn = within(rowOf(CS479)).getByRole("button", { name: `Turn on again: the alert for ${CS479}` });
    await user.dblClick(turnOn);

    expect(within(rowOf(CS479)).getByRole("button", { name: /^Turning on/ })).toBeDisabled();
    expect(within(main()).getByRole("button", { name: `Stop watching ${CS479}` })).toBeDisabled();
    held.open();
    const turnOff = await within(rowOf(CS479)).findByRole("button", { name: `Turn off the alert for ${CS479}` });
    expect(rowOf(CS479)).toHaveTextContent("Alert on·Turn off");
    await waitFor(() => expect(turnOff).toHaveFocus());
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(`Alert on for ${CS479}. We’ll email you once when a seat opens.`));
    expect(bodies).toEqual([{ enabled: true }]);
  });

  it("turns an alert off and says no email will come (WL-14)", async () => {
    const bodies = recordBodies(/^\/api\/watchlist\/233\/notify$/);
    const toasts = spyOnToasts();
    const { user, backend } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));
    expect(await within(rowOf(BET)).findByRole("button", { name: `Notify me when a seat opens in ${BET}` })).toBeInTheDocument();
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(`Alert off for ${BET}. No email will come for it.`));
    expect(bodies).toEqual([{ enabled: false }]);
    expect(backend.db().account.watchlist.find((row) => row.id === 233)?.notifyEnabled).toBe(false);
  });

  it("goes back to the alert as it was, with an error toast and Retry, when the server refuses (WL-15)", async () => {
    server.use(http.post("*/api/watchlist/:itemId/notify", () => new HttpResponse("Internal Server Error", { status: 500 }), { once: true }));
    const { error: errors } = spyOnToasts();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));

    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    // One toast, the page's own: the data layer's failure toast stays quiet for this request.
    const [message, options] = errors.mock.calls[0] ?? [];
    expect(message).toBe(`Couldn’t turn the alert off for ${BET}. Nothing changed.`);
    expect(rowOf(BET)).toHaveTextContent("Alert on·Turn off");
    expect(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` })).toBeEnabled();

    expect(options?.action?.label).toBe("Retry");
    act(() => options?.action?.onClick());
    expect(await within(rowOf(BET)).findByRole("button", { name: `Notify me when a seat opens in ${BET}` })).toBeInTheDocument();
  });

  it.each([
    [409, "no_email_address", "Seat alerts need an email address, and your account does not have one yet. Sign out and sign in again, then turn the alert on."],
    [400, "term_finished", "This watch's term has finished, so its seats are no longer checked."],
    [400, "term_unknown", "This watch's term is not one the app offers, so its seats are not checked."],
  ])("shows the server’s own sentence for a %s %s refusal, with no Retry, since trying again cannot help", async (status, code, message) => {
    server.use(http.post("*/api/watchlist/:itemId/notify", () => HttpResponse.json({ detail: { error: code, message } }, { status }), { once: true }));
    const { error: errors } = spyOnToasts();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(CS479)).getByRole("button", { name: `Turn on again: the alert for ${CS479}` }));

    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    const [shown, options] = errors.mock.calls[0] ?? [];
    // Curled, as every apostrophe a student reads is (ruling 13a).
    expect(shown).toBe(message.replace("watch's", "watch’s"));
    expect(options?.action).toBeUndefined();
    expect(options?.id).toBe("watchlist-alert-219");
    expect(within(rowOf(CS479)).getByRole("button", { name: `Turn on again: the alert for ${CS479}` })).toBeEnabled();
  });

  it("clears a row’s failure toast once a later try on that row succeeds", async () => {
    server.use(http.post("*/api/watchlist/:itemId/notify", () => new HttpResponse("Internal Server Error", { status: 500 }), { once: true }));
    const dismissed = vi.spyOn(notify, "dismiss");
    const { error: errors, success } = spyOnToasts();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    expect(errors.mock.calls[0]?.[1]?.id).toBe("watchlist-alert-233");

    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));
    await waitFor(() => expect(success).toHaveBeenCalledWith(`Alert off for ${BET}. No email will come for it.`));
    expect(dismissed).toHaveBeenCalledWith("watchlist-alert-233");
    expect(dismissed.mock.invocationCallOrder[0]).toBeLessThan(success.mock.invocationCallOrder[0] ?? 0);
  });

  it("does not let a list read that started before a change land after it and flip the alert back (WL-15)", async () => {
    // Another row's change is still on its way, so the list is not read again when this one
    // settles: only cancelling the older read keeps it from landing.
    const otherChange = gate();
    const stale = gate();
    let reads = 0;
    server.use(
      http.post("*/api/watchlist/219/notify", async () => {
        await otherChange.promise;
      }),
      http.get("*/api/watchlist", async () => {
        reads += 1;
        if (reads !== 2) return undefined;
        // The second read answers with the list as it was before the alert went off.
        await stale.promise;
        return HttpResponse.json([
          buildWatchlistItem({ id: 233, section_id: 4904, course_id: "BET 210", section_code: "LEC 081", seats_current: 250, seats_capacity: 250, notify_enabled: true }),
        ]);
      }),
    );
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(CS479)).getByRole("button", { name: `Turn on again: the alert for ${CS479}` }));
    await user.click(within(main()).getByRole("button", { name: "Refresh seats" }));
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));
    await within(rowOf(BET)).findByRole("button", { name: `Notify me when a seat opens in ${BET}` });

    stale.open();
    await act(() => stale.promise);
    expect(within(rowOf(BET)).getByRole("button", { name: `Notify me when a seat opens in ${BET}` })).toBeInTheDocument();
    otherChange.open();
    await within(rowOf(CS479)).findByRole("button", { name: `Turn off the alert for ${CS479}` });
    expect(within(rowOf(BET)).getByRole("button", { name: `Notify me when a seat opens in ${BET}` })).toBeInTheDocument();
  });

  it("never sends a second change for a row whose change is on its way, from the row or the unsubscribe prompt (WL-15, BUG-46)", async () => {
    const requests = recordRequests();
    const held = gate();
    server.use(
      http.post("*/api/watchlist/233/notify", async () => {
        await held.promise;
      }),
    );
    const { error } = spyOnToasts();
    const { user } = await openWatchlist({ route: `${WATCHLIST}?unsubscribe=true` });
    await screen.findByRole("table");
    const prompt = await screen.findByRole("region", { name: "Turn off your watchlist alerts?" });
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));
    await user.click(await within(prompt).findByRole("button", { name: "Turn off 2 alerts" }));

    // The prompt sends only MATH 135's change, and says BET 210's was not sent by it.
    await waitFor(() => expect(error).toHaveBeenCalledWith(`Turned off 1 of 2 alerts. Still on: ${BET}.`));
    expect(requests.filter((request) => request.startsWith("POST"))).toEqual(["POST /api/watchlist/233/notify", "POST /api/watchlist/231/notify"]);
    held.open();
    await within(rowOf(BET)).findByRole("button", { name: `Notify me when a seat opens in ${BET}` });
  });
});

describe("Watchlist: stop watching (WL-17 to WL-19)", () => {
  it("asks first, saying what happens to the alert and the slots, with Keep watching focused (WL-17)", async () => {
    const requests = recordRequests();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Stop watching ${BET}` }));

    // Found by role alone: a name filter makes every poll compute names across the whole app.
    const dialog = await screen.findByRole("alertdialog");
    // The code is its own element (set in mono), which the name computation separates with a space.
    expect(dialog).toHaveAccessibleName(/^Stop watching BET 210 LEC 081 ?\?$/);
    expect(dialog).toHaveTextContent("Its alert is on. Removing the section turns the alert off too, so no email will come for it.");
    expect(dialog).toHaveTextContent("It frees a slot: 3 of 5 used after this.");
    expect(within(dialog).getByRole("button", { name: "Keep watching" })).toHaveFocus();

    await user.click(within(dialog).getByRole("button", { name: "Keep watching" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(rowOf(BET)).toBeInTheDocument();
    expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual([]);
  });

  it("words the question by the alert: emailed, or none", async () => {
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(CS479)).getByRole("button", { name: `Stop watching ${CS479}` }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Its one alert email went out on 12 Nov. Nothing else is waiting on it.");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await user.click(within(rowOf(CS341)).getByRole("button", { name: `Stop watching ${CS341}` }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("It has no alert on.");
  });

  it("sends one DELETE however often it is confirmed, says so, and the row leaves; focus goes to the next row (WL-18, WL-19)", async () => {
    const requests = recordRequests();
    const deletes = () => requests.filter((request) => request.startsWith("DELETE"));
    const toasts = spyOnToasts();
    // The removal stays on its way until the test lets it through, so both clicks land while it is.
    const held = gate();
    server.use(
      http.delete("*/api/watchlist/:itemId", async () => {
        await held.promise;
      }),
    );
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Stop watching ${BET}` }));
    const dialog = await screen.findByRole("alertdialog");
    await user.dblClick(within(dialog).getByRole("button", { name: "Stop watching" }));

    expect(within(dialog).getByRole("button", { name: "Stopping…" })).toBeDisabled();
    expect(deletes()).toEqual(["DELETE /api/watchlist/233"]);
    held.open();
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(`Removed ${BET} from your watchlist.`));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(within(main()).queryByRole("button", { name: `Stop watching ${BET}` })).toBeNull();
    expect(deletes()).toEqual(["DELETE /api/watchlist/233"]);
    await waitFor(() => expect(within(rowOf(CS479)).getByRole("button", { name: `Stop watching ${CS479}` })).toHaveFocus());
    expect(slotLine()).toHaveTextContent("3 of 5 slots");
  });

  it("keeps the row and the question when the removal fails, with the reason (WL-18)", async () => {
    server.use(http.delete("*/api/watchlist/:itemId", () => new HttpResponse("Internal Server Error", { status: 500 }), { once: true }));
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Stop watching ${BET}` }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Stop watching" }));

    expect(await screen.findByText("Something went wrong on our side. Please try again.")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Stop watching" })).toBeEnabled();
    expect(rowOf(BET, { hidden: true })).toBeInTheDocument();
  });

  it("sends nothing and stays open when the row’s alert is changing, then removes it once that settles", async () => {
    // The alert change is started from a failure toast's Retry while the question is open.
    const { error: errors, success } = spyOnToasts();
    server.use(http.post("*/api/watchlist/:itemId/notify", () => new HttpResponse("Internal Server Error", { status: 500 }), { once: true }));
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Turn off the alert for ${BET}` }));
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    const retry = errors.mock.calls[0]?.[1]?.action?.onClick;
    if (retry === undefined) throw new Error("The failure toast has no Retry.");

    const held = gate();
    server.use(
      http.post("*/api/watchlist/:itemId/notify", async () => {
        await held.promise;
      }),
    );
    const requests = recordRequests();
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Stop watching ${BET}` }));
    const dialog = await screen.findByRole("alertdialog");
    act(() => retry());
    await user.click(within(dialog).getByRole("button", { name: "Stop watching" }));

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Stop watching" })).toBeEnabled();
    expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual([]);
    expect(success).not.toHaveBeenCalledWith(`Removed ${BET} from your watchlist.`);

    held.open();
    await waitFor(() => expect(success).toHaveBeenCalledWith(`Alert off for ${BET}. No email will come for it.`));
    await user.click(within(dialog).getByRole("button", { name: "Stop watching" }));
    await waitFor(() => expect(success).toHaveBeenCalledWith(`Removed ${BET} from your watchlist.`));
    expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual(["DELETE /api/watchlist/233"]);
  });

  it("never brings back a row removed while an older read of the list was on its way (WL-19)", async () => {
    const stale = gate();
    let reads = 0;
    server.use(
      http.get("*/api/watchlist", async () => {
        reads += 1;
        if (reads !== 2) return undefined;
        await stale.promise;
        return HttpResponse.json([
          buildWatchlistItem({ id: 233, section_id: 4904, course_id: "BET 210", section_code: "LEC 081", seats_current: 250, seats_capacity: 250, notify_enabled: true }),
          buildWatchlistItem({ id: 228 }),
        ]);
      }),
    );
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(main()).getByRole("button", { name: "Refresh seats" }));
    await user.click(within(rowOf(BET)).getByRole("button", { name: `Stop watching ${BET}` }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Stop watching" }));
    await waitFor(() => expect(within(main()).queryByRole("button", { name: `Stop watching ${BET}` })).toBeNull());

    stale.open();
    await waitFor(() => expect(reads).toBeGreaterThanOrEqual(3));
    expect(within(main()).queryByRole("button", { name: `Stop watching ${BET}` })).toBeNull();
  });
});

describe("Watchlist: live seats and their age (WL-20, BUG-48)", () => {
  it("lays UW’s live seats over the stored copy, with the time UW gave them, and arms by the live status", async () => {
    // The list's stored copy has CS 341 nearly full (73/81); UW says it filled up 10 minutes ago.
    const filled = minutesAgo(10);
    server.use(http.get("*/api/courses/CS%20341/seats", () => liveSeats("CS 341", filled, [[5607, 81, 81]])));
    const requests = recordRequests();
    const { user } = await openWatchlist();
    await screen.findByRole("table");

    const cs341 = () => rowOf(CS341);
    await waitFor(() => expect(within(cs341()).getByText("81 of 81 seats taken")).toBeInTheDocument());
    expect(cs341()).toHaveTextContent(`Fullat ${clock(filled)}`);
    expect(rowsShown()).toEqual(["# Full3", BET, CS341, CS479, "# Open1", MATH]);
    // The oldest time on the page: every count shown is at least that fresh.
    expect(pageHead()).toHaveTextContent(`Seats updated ${clock(filled)}`);
    expect(seatReads(requests).sort()).toEqual(
      ["BET%20210", "CS%20341", "CS%20479", "MATH%20135"].map((course) => `GET /api/courses/${course}/seats?term=${WINTER}`),
    );

    // Full now, so the student can arm it; changing an alert reads no seats and moves no time.
    await user.click(within(cs341()).getByRole("button", { name: `Notify me when a seat opens in ${CS341}` }));
    await within(cs341()).findByRole("button", { name: `Turn off the alert for ${CS341}` });
    expect(pageHead()).toHaveTextContent(`Seats updated ${clock(filled)}`);
  });

  it("says the seats are the saved copy, with no time, when UW gives no live numbers", async () => {
    server.use(http.get("*/api/courses/:courseId/seats", ({ params }) => storedSeats(String(params.courseId))));
    await openWatchlist();
    await screen.findByRole("table");
    await waitFor(() => expect(pageHead()).toHaveTextContent("Saved seats, not live"));
    expect(pageHead()).not.toHaveTextContent(/updated/);
    for (const name of [BET, MATH, CS341, CS479]) expect(rowOf(name)).toHaveTextContent("saved, not live");
    expect(main()).not.toHaveTextContent(/at \d\d:\d\d/);
  });

  it("says which rows are live when only some courses answered live, and that the rest are saved", async () => {
    const at = minutesAgo(3);
    server.use(
      http.get("*/api/courses/:courseId/seats", ({ params }) => {
        const courseId = String(params.courseId);
        if (courseId === "MATH 135") return liveSeats(courseId, at, [[6096, 5, 120]]);
        return courseId === "CS 479" ? new HttpResponse("Internal Server Error", { status: 500 }) : storedSeats(courseId);
      }),
    );
    await openWatchlist();
    await screen.findByRole("table");
    await waitFor(() => expect(pageHead()).toHaveTextContent("Some seats saved, not live"));
    expect(rowOf(MATH)).toHaveTextContent(`Openat ${clock(at)}`);
    expect(within(rowOf(MATH)).getByText("5 of 120 seats taken")).toBeInTheDocument();
    for (const name of [BET, CS341, CS479]) expect(rowOf(name)).toHaveTextContent("saved, not live");
  });

  it("says the seats are being checked until UW answers, with the stored numbers on screen meanwhile", async () => {
    const held = gate();
    server.use(
      http.get("*/api/courses/:courseId/seats", async () => {
        await held.promise;
      }),
    );
    await openWatchlist();
    await screen.findByRole("table");
    expect(pageHead()).toHaveTextContent("Checking seats…");
    expect(within(main()).getByRole("button", { name: "Refresh seats" })).toBeDisabled();
    expect(rowOf(CS341)).toHaveTextContent("Nearly fullchecking…");

    held.open();
    await waitFor(() => expect(pageHead()).toHaveTextContent(/^Watchlist.*Seats updated \d\d:\d\dRefresh seats$/));
    expect(rowOf(CS341)).toHaveTextContent(/Nearly fullat \d\d:\d\d/);
  });

  it("reads the list and the live seats again on Refresh seats, and when the window comes back after a minute", async () => {
    const requests = recordRequests();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await waitFor(() => expect(pageHead()).toHaveTextContent(/Seats updated/));
    const reads = () => requests.filter((request) => request === `GET /api/watchlist?term=${WINTER}`).length;
    expect(reads()).toBe(1);
    expect(seatReads(requests)).toHaveLength(4);

    await user.click(within(main()).getByRole("button", { name: "Refresh seats" }));
    await waitFor(() => expect(seatReads(requests)).toHaveLength(8));
    await waitFor(() => expect(reads()).toBe(2));

    // Coming back within the minute asks UW nothing; after it, every watched course is asked again.
    const realNow = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 61_000);
    onTestFinished(() => later.mockRestore());
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    onTestFinished(() => focusManager.setFocused(undefined));
    await waitFor(() => expect(seatReads(requests)).toHaveLength(12));
    await waitFor(() => expect(reads()).toBe(3));
  });

  it("toasts nothing for an alert that emailed before the page opened, however often the list is read", async () => {
    const toasts = spyOnToasts();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    // CS 479's one email went out on 12 Nov: its row says so, and that is all.
    expect(rowOf(CS479)).toHaveTextContent("Emailed 12 Nov·Turn on again");
    await user.click(within(main()).getByRole("button", { name: "Refresh seats" }));
    await waitFor(() => expect(within(main()).getByRole("button", { name: "Refresh seats" })).toBeEnabled());
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it("says when an alert that was on has emailed since the last read, once, and the row says what to do next", async () => {
    // BET 210's alert is on and UW shows a seat free. On the second read the server has emailed.
    let reads = 0;
    server.use(
      http.get("*/api/watchlist", () => {
        reads += 1;
        if (reads === 1) return undefined;
        const sentAt = new Date();
        sentAt.setSeconds(0, 0);
        return HttpResponse.json([
          buildWatchlistItem({
            id: 233,
            section_id: 4904,
            course_id: "BET 210",
            course_title: "Business Technology and Infrastructure",
            section_code: "LEC 081",
            day_pattern: null,
            start_time: null,
            end_time: null,
            location: "ONLN ONLINE",
            seats_current: 249,
            seats_capacity: 250,
            notify_enabled: false,
            last_notified_at: sentAt.toISOString(),
          }),
        ]);
      }),
      http.get("*/api/courses/BET%20210/seats", () => liveSeats("BET 210", new Date(), [[4904, 249, 250]])),
    );
    const toasts = spyOnToasts();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    await user.click(within(main()).getByRole("button", { name: "Refresh seats" }));

    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`^A seat opened in ${BET}\\. We emailed you at \\d\\d:\\d\\d\\.$`)),
        { codes: [expect.stringMatching(/^\d\d:\d\d$/)] },
      ),
    );
    const row = rowOf(BET);
    await waitFor(() => expect(row).toHaveTextContent(/A seat opened at \d\d:\d\d\. Add class 4904 on Quest\./));
    expect(within(row).getByRole("link", { name: /^Open Quest/ })).toHaveAttribute("target", "_blank");
    expect(row).toHaveTextContent(/Emailed \d\d:\d\d/);
    expect(within(row).queryByRole("button", { name: /Turn on again/ })).toBeNull();

    // Read again: the same email is not news.
    await user.click(within(main()).getByRole("button", { name: "Refresh seats" }));
    await waitFor(() => expect(reads).toBe(3));
    await waitFor(() => expect(within(main()).getByRole("button", { name: "Refresh seats" })).toBeEnabled());
    expect(toasts.success.mock.calls.filter(([message]) => /^A seat opened/.test(String(message)))).toHaveLength(1);
  });
});

describe("Watchlist: unsubscribe from the alert email (WL-21, BUG-49)", () => {
  it("offers to turn off every alert that is on, does it with one request each, and leaves the sections (WL-21)", async () => {
    const bodies = recordBodies(/^\/api\/watchlist\/\d+\/notify$/);
    const { user, router } = await openWatchlist({ route: `${WATCHLIST}?unsubscribe=true` });
    const prompt = await screen.findByRole("region", { name: "Turn off your watchlist alerts?" });
    expect(await within(prompt).findByText(/^You came from the link/)).toHaveTextContent(
      `You came from the link at the bottom of an alert email. Two alerts are on in Winter 2027: ${BET} and ${MATH}. The sections stay on your list; only the emails stop.`,
    );

    await user.click(within(prompt).getByRole("button", { name: "Turn off 2 alerts" }));
    expect(await screen.findByText("Turned off 2 alerts. No more alert emails will come for them.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Turn off your watchlist alerts?" })).toBeNull());
    expect(router.state.location.search).toBe("");
    expect(bodies).toEqual([{ enabled: false }, { enabled: false }]);
    expect(rowOf(BET)).toHaveTextContent("Notify me");
    expect(rowOf(MATH)).toHaveTextContent("Alerts are for full sections");
  });

  it("counts the alerts of every term, not only the one on screen", async () => {
    const page = renderWithProviders({ route: `${WATCHLIST}?unsubscribe=true` });
    page.backend.db().account.watchlist.push({ id: 400, sectionId: 5607, courseId: "CS 341", term: SPRING, notifyEnabled: true, lastNotifiedAt: null, createdAt: 0 });
    const prompt = await screen.findByRole("region", { name: "Turn off your watchlist alerts?" });
    expect(await within(prompt).findByText(/^You came from the link/)).toHaveTextContent(
      `Three alerts are on: ${BET} and ${MATH} in Winter 2027; CS 341 Class 5607 in Spring 2027.`,
    );
    expect(within(prompt).getByRole("button", { name: "Turn off 3 alerts" })).toBeInTheDocument();
  });

  it("changes nothing when the student keeps them", async () => {
    const requests = recordRequests();
    const { user, router } = await openWatchlist({ route: `${WATCHLIST}?unsubscribe=true` });
    const prompt = await screen.findByRole("region", { name: "Turn off your watchlist alerts?" });
    await user.click(within(prompt).getByRole("button", { name: "Keep them" }));
    expect(screen.queryByRole("region", { name: "Turn off your watchlist alerts?" })).toBeNull();
    expect(router.state.location.search).toBe("");
    expect(requests.filter((request) => request.startsWith("POST"))).toEqual([]);
  });

  it("keeps the request through sign-in (WL-21)", async () => {
    const { router } = renderWithProviders({ route: `${WATCHLIST}?unsubscribe=true`, auth: "signedOut" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/auth"));
    expect(new URLSearchParams(router.state.location.search).get("redirect")).toBe(`${WATCHLIST}?unsubscribe=true`);
  });
});

describe("Watchlist: another term (WL-22, BUG-70)", () => {
  it("shows a loading state and then only the new term’s sections", async () => {
    const requests = recordRequests();
    const { user } = await openWatchlist();
    await screen.findByRole("table");
    const release = holdWatchlistReads();

    const [termButton] = await screen.findAllByRole("button", { name: /Winter 2027/ });
    if (termButton === undefined) throw new Error("No term menu.");
    await user.click(termButton);
    await user.click(await screen.findByRole("menuitemradio", { name: /Spring 2027/ }));

    expect(await within(main()).findByText("Loading your watchlist…")).toBeInTheDocument();
    expect(within(main()).queryByText("BET 210")).toBeNull();
    release();
    expect(await within(main()).findByText("Your watchlist is empty.")).toBeInTheDocument();
    expect(within(main()).getByText(/^Showing Spring 2027\./)).toBeInTheDocument();
    expect(requests).toContain(`GET /api/watchlist?term=${SPRING}`);
  });
});

describe("Watchlist: names and links (WL-16, WL-23)", () => {
  it("opens the course page in the same tab, with no external-link mark, and names every control by its section", async () => {
    await openWatchlist();
    await screen.findByRole("table");
    const row = within(rowOf(BET));
    for (const link of [row.getByRole("link", { name: "BET 210" }), row.getByRole("link", { name: "Business Technology and Infrastructure" })]) {
      expect(link).toHaveAttribute("href", "/app/courses/BET%20210");
      expect(link).not.toHaveAttribute("target");
      expect(link).not.toHaveTextContent(/new tab/);
    }
    for (const name of [BET, MATH, CS341, CS479]) {
      expect(within(main()).getByRole("button", { name: `Stop watching ${name}` })).toBeInTheDocument();
    }
  });
});
