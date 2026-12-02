import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ScheduleCourseRow } from "@/demo/db";
import { safeStorage } from "@/stores/storage";
import { BACKUP, openSchedule, PLAN_A, panel, pinToday, section, week } from "./testing/page";
import { courseColoursStore } from "./stores/courseColoursStore";
import { PANEL_WIDTH, scheduleUiStore } from "./stores/scheduleUiStore";

pinToday();
vi.setConfig({ testTimeout: 20_000 });

const toast = (text: string) =>
  screen.findByText((_, element) => element?.textContent === text && Array.from(element.children).every((child) => child.textContent !== text));

/** A blob's text, read the way jsdom can (its Blob has no `text()`). */
function readText(blob: Blob | undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    if (blob === undefined) return reject(new Error("No file was made"));
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Not text")));
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsText(blob);
  });
}

describe("the panel (SC-37 to SC-47)", () => {
  it("lists each course with its colour, code, sections and Remove, and removes a whole course after asking (SC-37, SC-40)", async () => {
    const { user, backend } = await openSchedule();
    const courses = section(/^Courses/);
    expect(within(courses).getByRole("heading")).toHaveTextContent("Courses 5");
    expect(courses).toHaveTextContent("7 sections");
    const rows = within(courses).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "BET 210LEC 081 · online",
      "CS 341LEC 001, TUT 101",
      "CS 479LEC 003",
      "ECON 101LEC 002",
      "MATH 135LEC 001, TUT 101",
    ]);
    expect(within(courses).getByRole("link", { name: "CS 341" })).toHaveAttribute("href", "/app/courses/CS%20341");

    await user.click(within(courses).getByRole("button", { name: "Remove MATH 135 from Plan A" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove MATH 135 from Plan A?" });
    expect(dialog).toHaveTextContent("Its 2 sections, LEC 001 and TUT 101, leave Plan A.");
    await user.click(within(dialog).getByRole("button", { name: "Remove MATH 135" }));
    expect(await toast("Removed MATH 135 from Plan A.")).toBeInTheDocument();
    await waitFor(() => expect(backend.db().schedule(PLAN_A)?.courses.some((row) => row.courseId === "MATH 135")).toBe(false));
    expect(within(week()).queryByRole("button", { name: /^MATH 135/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Conflicts/ })).not.toBeInTheDocument();
  });

  it("gives each course one colour in every view, lets the student pick another of eight, and remembers it (SC-38)", async () => {
    const { user } = await openSchedule();
    const block = () => within(week()).getByRole("button", { name: /^CS 341 LEC 001, Tue/ });
    expect(block()).toHaveAttribute("data-c", "1");
    expect(screen.getByRole("button", { name: "BET 210 LEC 081, Online, 250/250 Full" })).toHaveAttribute("data-c", "5");
    await user.click(within(section(/^Courses/)).getByRole("button", { name: "Colour for CS 341: Sky. Change" }));
    const picker = await screen.findByRole("radiogroup", { name: "Colour for CS 341" });
    const swatches = within(picker).getAllByRole("radio");
    expect(swatches).toHaveLength(8);
    expect(swatches.map((swatch) => swatch.textContent)).toEqual(["CS 341Sky", "IrisIris · CS 479", "RoseRose · MATH 135", "LemonLemon · ECON 101", "AquaAqua · BET 210", "PlumPlum", "StoneStone", "SteelSteel"]);
    // One tab stop, on the chosen colour; the arrow keys change it and keep the picker open.
    expect(swatches.map((swatch) => swatch.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1]);
    act(() => swatches[0]?.focus());
    await user.keyboard("{ArrowRight}");
    expect(block()).toHaveAttribute("data-c", "2");
    const iris = within(picker).getAllByRole("radio")[1];
    expect(iris).toHaveFocus();
    expect(iris).toHaveAttribute("aria-checked", "true");
    expect(iris).toHaveTextContent("CS 341Iris · CS 479");
    await user.click(within(picker).getByRole("radio", { name: /^Plum/ }));
    expect(screen.queryByRole("radiogroup", { name: "Colour for CS 341" })).not.toBeInTheDocument();
    expect(block()).toHaveAttribute("data-c", "6");
    expect(courseColoursStore.getState().colours["CS 341"]).toBe(5);
    await user.click(screen.getByRole("radio", { name: "Month" }));
    // The month's code loads when it is first opened.
    expect((await screen.findByRole("button", { name: /^Tuesday Jan 12/ })).querySelector("[data-c]")).toHaveAttribute("data-c", "6");
  });

  it("names each conflict in words with a Remove for each section (SC-41, SC-42)", async () => {
    const { user, backend } = await openSchedule();
    const conflicts = section(/^Conflicts/);
    expect(conflicts).toHaveTextContent("01CS 479 LEC 003 and MATH 135 TUT 101 overlap on Mon, 16:00 to 17:20.");
    expect(conflicts).not.toHaveTextContent(/on M\b|T,h/);
    await user.click(within(conflicts).getByRole("button", { name: "Remove MATH 135 TUT 101" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /^Conflicts/ })).not.toBeInTheDocument());
    await waitFor(() => expect(backend.db().schedule(PLAN_A)?.courses.some((row) => row.sectionId === 6247)).toBe(false));
  });

  it("lists the server’s warnings and each full section with where its watch stands (SC-43)", async () => {
    await openSchedule();
    const warnings = section(/^Warnings/);
    expect(warnings).toHaveTextContent("CS 341: Missing required TST section. Please add it to your schedule.");
    expect(warnings).toHaveTextContent(/Full CS 479 LEC 003 is full \(67\/67\)\. Its alert emailed you on \d+ Nov and is off now\. Turn it on again/);
    expect(warnings).toHaveTextContent("Full BET 210 LEC 081 is full (250/250). It is on your watchlist with an alert on.");
  });

  it("lists back-to-back classes with their gap and '? min' while rooms are not posted (SC-44)", async () => {
    await openSchedule();
    const walks = section(/^Walking times/);
    expect(within(walks).getByRole("heading")).toHaveTextContent("Walking times 3");
    const rows = within(walks).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "MATH 135 LEC 001→to ECON 101 LEC 002? minwalkMon Wed · 10 min gap",
      "ECON 101 LEC 002→to CS 479 LEC 003? minwalkMon Wed · 10 min gap",
      "ECON 101 LEC 002→to MATH 135 TUT 101? minwalkMon · 10 min gap",
    ]);
    expect(walks).toHaveTextContent("Every Winter 2027 room reads “UW U”: on campus, room not posted. Walks show ? min until UW posts rooms.");
  });

  it("names the building for two classes in one building, times the others, and says nothing of “UW U” once rooms are posted (owner report 2026-12-01)", async () => {
    await openSchedule({ scenario: "posted" });
    const walks = section(/^Walking times/);
    const rows = within(walks).getAllByRole("listitem");
    // MATH 135 is in MC 4020 and MC 4045, ECON 101 in MC 2066, CS 479 in QNC 1502 (6.0 min from MC).
    expect(rows.map((row) => row.textContent)).toEqual([
      "MATH 135 LEC 001→to ECON 101 LEC 002MCsame buildingMon Wed · 10 min gap",
      "ECON 101 LEC 002→to CS 479 LEC 0036 mincomfortableMon Wed · 10 min gap",
      "ECON 101 LEC 002→to MATH 135 TUT 101MCsame buildingMon · 10 min gap",
    ]);
    expect(walks).not.toHaveTextContent("? min");
    expect(walks).not.toHaveTextContent("UW U");
  });

  it("says why there are no walks: under two in-person classes, or none back to back (SC-45)", async () => {
    const { user } = await openSchedule({ route: `/app/schedule?schedule=${BACKUP}` });
    expect(section(/^Walking times/)).toHaveTextContent("No back-to-back classes within 30 minutes of each other.");
    await user.click(screen.getByRole("button", { name: /^Schedule: / }));
    await user.click(await screen.findByRole("menuitem", { name: "New schedule" }));
    await user.click(await screen.findByRole("button", { name: "Create schedule" }));
    await waitFor(() => expect(section(/^Walking times/)).toHaveTextContent("Add at least 2 in-person courses to see walking times."));
  });

  it("shows No courses yet only for a schedule with no sections, with a way to Courses (SC-46)", async () => {
    const { user } = await openSchedule({ route: `/app/schedule?schedule=${BACKUP}` });
    expect(screen.queryByText("No courses yet.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Schedule: / }));
    await user.click(await screen.findByRole("menuitem", { name: "New schedule" }));
    await user.click(await screen.findByRole("button", { name: "Create schedule" }));
    expect(await screen.findByText("No courses yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/app/courses");
    expect(section(/^Courses/)).toHaveTextContent("None yet. A course takes the next free colour when you add it.");
    expect(screen.getByRole("button", { name: "Export to calendar (.ics)" })).toBeDisabled();
    expect(section(/^Export/)).toHaveTextContent("No courses to export");
    // Nothing to explain or count: no legend and no walk count.
    expect(screen.queryByRole("group", { name: "Legend" })).not.toBeInTheDocument();
    expect(within(section(/^Walking times/)).getByRole("heading")).toHaveTextContent(/^Walking times$/);
    // The term's other schedules say when classes run, so the empty one opens on the real first week, not the term code's guess.
    expect(screen.getByRole("heading", { level: 2, name: "Jan 11 – 15, 2027" })).toBeInTheDocument();
    expect(screen.getByText("Week 1 · classes run Jan 11 to Apr 12")).toBeInTheDocument();
  });

  it("keeps the shelf and shows no No courses yet for a schedule of only online, or only untimed, sections (SC-46, BUG-65)", async () => {
    const { backend, queryClient } = await openSchedule();
    const plan = backend.db().schedule(PLAN_A);
    const online = plan?.courses.find((row) => row.courseId === "BET 210");
    const lecture = plan?.courses.find((row) => row.courseId === "ECON 101");
    if (plan === undefined || online === undefined || lecture === undefined) throw new Error("Plan A is not seeded as expected");
    const holdOnly = async (row: ScheduleCourseRow) => {
      plan.courses = [row];
      await act(() => queryClient.invalidateQueries());
      await waitFor(() => expect(within(section(/^Courses/)).getByRole("heading")).toHaveTextContent("Courses 1"));
    };
    const shelf = () => screen.getByRole("region", { name: "No set time" });

    await holdOnly(online);
    expect(within(shelf()).getByRole("button", { name: "BET 210 LEC 081, Online, 250/250 Full" })).toBeInTheDocument();
    expect(screen.queryByText("No courses yet.")).not.toBeInTheDocument();

    await holdOnly({ ...lecture, startTime: null, endTime: null });
    expect(within(shelf()).getByRole("button", { name: /^ECON 101 LEC 002, / })).toBeInTheDocument();
    expect(shelf()).toHaveTextContent("Classes with no posted time get this shelf instead of a made-up slot.");
    expect(screen.queryByText("No courses yet.")).not.toBeInTheDocument();
  });

  it("links to Quest in a new tab (SC-47)", async () => {
    await openSchedule();
    const quest = within(section(/^Export/)).getByRole("link", { name: /Open Quest/ });
    expect(quest).toHaveAttribute("href", "https://quest.pecs.uwaterloo.ca/");
    expect(quest).toHaveAttribute("target", "_blank");
  });

  it("downloads the calendar file with the schedule’s name and copies the class numbers for Quest (SC-53)", async () => {
    const created: Blob[] = [];
    URL.createObjectURL = (blob: Blob) => {
      created.push(blob);
      return "blob:schedule";
    };
    const revoked: string[] = [];
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(URL, "createObjectURL");
      Reflect.deleteProperty(URL, "revokeObjectURL");
    });
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("Plan_A.ics");
    });

    const { user } = await openSchedule();
    const exportSection = section(/^Export/);
    expect(exportSection).toHaveTextContent("BET 210 LEC 081 has no set time, so it isn’t in the calendar file. It is in the class numbers.");
    await user.click(within(exportSection).getByRole("button", { name: "Export Plan A" }));
    const menu = await screen.findByRole("menu");
    // Said once: the menu's foot says it while the menu is open.
    expect(menu).toHaveTextContent("BET 210 LEC 081 has no set time, so it isn’t in the calendar file. It is in the class numbers.");
    expect(exportSection).not.toHaveTextContent("has no set time");
    expect(menu).toHaveTextContent("One event per section, weekly from Jan 11 to Apr 12: 6 sections.");
    expect(menu).toHaveTextContent("The 7 in Plan A: 4904, 5607, 5997, 8503, 3105, 5646, 6247");
    await user.click(within(menu).getByRole("menuitem", { name: /Calendar file/ }));
    expect(clicked).toHaveBeenCalledOnce();
    // Revoked later, never while a browser may still be starting the download.
    expect(revoked).toEqual([]);
    const ics = await readText(created[0]);
    expect(ics).toContain("SUMMARY:CS 341 LEC 001");
    expect(ics).toContain("DTSTART;TZID=America/Toronto:20270112T100000");
    expect(await toast("Downloaded Plan_A.ics")).toBeInTheDocument();

    await user.click(within(exportSection).getByRole("button", { name: "Export Plan A" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Copy class numbers/ }));
    // user-event puts a clipboard of its own in place for the test.
    expect(await navigator.clipboard.readText()).toBe("4904, 5607, 5997, 8503, 3105, 5646, 6247");
    expect(await toast("Copied 7 class numbers for Quest")).toBeInTheDocument();
  });

  it("puts the class numbers in the error when copying fails, since the menu has closed (SC-53)", async () => {
    const { user } = await openSchedule();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    await user.click(within(section(/^Export/)).getByRole("button", { name: "Export Plan A" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Copy class numbers/ }));
    expect(await toast("Couldn’t copy the class numbers. Here they are to copy by hand: 4904, 5607, 5997, 8503, 3105, 5646, 6247.")).toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("views and remembered settings (SC-30 to SC-32, SC-48 to SC-51)", () => {
  it("shows the month Monday to Sunday with up to three classes a day, and opens a day from it (SC-32)", async () => {
    const { user } = await openSchedule();
    await user.click(screen.getByRole("radio", { name: "Month" }));
    const monday = screen.getByRole("button", { name: "Monday Jan 11, 4 classes, 1 conflict, first day of classes" });
    expect(monday).toHaveTextContent("First day of classes");
    expect(monday).toHaveTextContent("+1 more");
    await user.click(monday);
    expect(screen.getByRole("heading", { level: 2, name: "Mon Jan 11, 2027" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Day" })).toHaveAttribute("aria-checked", "true");
  });

  it("offers written day choices and keeps every class’s day on screen (SC-26, SC-30, SC-31)", async () => {
    const { user } = await openSchedule();
    await user.click(screen.getByRole("button", { name: "Days, hours and labels" }));
    const popover = await screen.findByRole("dialog", { name: "Days, hours and labels" });
    await user.click(within(popover).getByRole("radio", { name: "Every day" }));
    expect(within(week()).getAllByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/, { selector: "b" }).map((head) => head.textContent)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    await user.click(within(popover).getByRole("checkbox", { name: "Section" }));
    // The section line goes; the code stays, and the hover card still names the section.
    const block = within(week()).getByRole("button", { name: /^CS 341 LEC 001, Tue/ });
    expect(block.querySelector(".sc-blk__sec")).toBeNull();
    expect(block).toHaveTextContent(/^CS 341/);
  });

  it("remembers the view per schedule, and opens on the term’s first week, never a stored date (SC-07, SC-48, SC-49)", async () => {
    const { user } = await openSchedule();
    await user.click(screen.getByRole("radio", { name: "Month" }));
    await user.click(screen.getByRole("button", { name: /^Schedule: / }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Backup/ }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Week" })).toHaveAttribute("aria-checked", "true"));
    await user.click(screen.getByRole("button", { name: /^Schedule: / }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Plan A/ }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Month" })).toHaveAttribute("aria-checked", "true"));
    expect(scheduleUiStore.getState().views[PLAN_A]?.mode).toBe("month");
    expect(JSON.stringify(scheduleUiStore.getState())).not.toMatch(/date/i);
  });

  it("ignores stored view settings that are malformed and still draws the page (SC-50)", async () => {
    safeStorage.setJson("gq:demo-user:schedule-ui", { version: 1, state: { lastActiveByTerm: { "1271": "x" }, views: { [PLAN_A]: { mode: "agenda", hours: "all", days: 7 } }, panelWidth: 5 } });
    act(() => scheduleUiStore.setState(scheduleUiStore.getInitialState(), true));
    await openSchedule();
    expect(screen.getByRole("radio", { name: "Week" })).toHaveAttribute("aria-checked", "true");
    expect(within(week()).getByText("08:00")).toBeInTheDocument();
  });

  it("resizes the panel with the keyboard between 240 and 600px and remembers the width (SC-51)", async () => {
    const { user } = await openSchedule();
    const handle = within(panel()).getByRole("separator", { name: "Panel width" });
    expect(handle).toHaveAttribute("aria-valuenow", String(PANEL_WIDTH.initial));
    handle.focus();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(handle).toHaveAttribute("aria-valuenow", String(PANEL_WIDTH.initial + 32));
    await user.keyboard("{End}");
    expect(handle).toHaveAttribute("aria-valuenow", "600");
    expect(scheduleUiStore.getState().panelWidth).toBe(600);
    fireEvent.keyDown(handle, { key: "Home" });
    expect(handle).toHaveAttribute("aria-valuenow", "240");
  });

});
