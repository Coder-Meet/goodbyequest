import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/api";
import type { DemoBackend } from "@/demo/backend";
import { snapshotSection } from "@/demo/schedules";
import { server } from "@/test/server";
import { SectionList } from "../section/SectionList";
import { renderKit, type RenderKitOptions, spyOnToasts, WINTER_2027 } from "../testing/renderKit";
import { answer, recordRequests } from "../testing/requests";
import { section } from "../testing/sections";
import { TERM_MISMATCH_MESSAGE } from "./messages";
import { useAddToSchedule } from "./useAddToSchedule";

const COURSES = "*/api/schedules/:scheduleId/courses";

function renderSections(classNumbers: readonly number[], options: RenderKitOptions = {}) {
  return renderKit(<SectionList term={WINTER_2027} label="Sections" sections={classNumbers.map(section)} />, options);
}

const scheduleButton = (name: string) => screen.findByRole("button", { name: `Add ${name} to a schedule` });

/** Leaves the demo account with Plan A (412) as its only Winter 2027 schedule. */
function keepOnlyPlanA(backend: DemoBackend) {
  const db = backend.db();
  db.account.schedules = db.account.schedules.filter((schedule) => schedule.id === 412);
}

/** Lets the first schedules request through and holds the next one until `release()`. */
function holdListRefetch() {
  let requests = 0;
  let release: (() => void) | null = null;
  server.use(
    http.get("*/api/schedules", async () => {
      requests += 1;
      if (requests === 1) return;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }),
  );
  return { waiting: () => release !== null, release: () => release?.() };
}

const sectionsIn = (backend: DemoBackend, scheduleId: number) => backend.db().schedule(scheduleId)?.courses.map((course) => course.sectionId) ?? [];

describe("add to schedule: no dialog when there is no choice to make", () => {
  it("creates 'My First Schedule' for the term when there is none, adds the section and says so (AS-01)", async () => {
    const toasts = spyOnToasts();
    const created = recordRequests("post", "*/api/schedules");
    const { user, backend } = renderSections([5845], { scenario: "empty" });
    await user.click(await scheduleButton("CS 341 LEC 002"));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Added CS 341 LEC 002 to My First Schedule.", expect.anything()));
    expect(created.map((request) => request.body)).toEqual([{ name: "My First Schedule", term: "1271" }]);
    const [first] = backend.db().account.schedules;
    expect(first === undefined ? [] : sectionsIn(backend, first.id)).toEqual([5845]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates exactly one schedule and adds once when Schedule is clicked twice (AS-11, BUG-36)", async () => {
    spyOnToasts();
    const created = recordRequests("post", "*/api/schedules");
    const added = recordRequests("post", COURSES);
    const { user, backend } = renderSections([5845], { scenario: "empty" });
    const button = await scheduleButton("CS 341 LEC 002");
    await user.dblClick(button);
    await user.click(button);

    await waitFor(() => expect(added).toHaveLength(1));
    expect(created).toHaveLength(1);
    expect(backend.db().account.schedules).toHaveLength(1);
  });

  it("ignores a second add of the same section while the first is on its way, also from code (AS-11)", async () => {
    spyOnToasts();
    const added = recordRequests("post", COURSES);
    function AddTwice() {
      const adder = useAddToSchedule(WINTER_2027);
      return (
        <button
          type="button"
          onClick={() => {
            adder.add(section(5891));
            adder.add(section(5891));
          }}
        >
          Add twice
        </button>
      );
    }
    const { user, backend } = renderKit(<AddTwice />, { prepare: keepOnlyPlanA });
    await user.click(screen.getByRole("button", { name: "Add twice" }));
    await waitFor(() => expect(sectionsIn(backend, 412)).toContain(5891));
    expect(added).toHaveLength(1);
  });

  it("waits for the schedules when clicked before they have loaded, then asks as usual", async () => {
    let release: (() => void) | null = null;
    server.use(
      http.get("*/api/schedules", async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }),
    );
    const { user } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    expect(screen.getByRole("button", { name: "Adding CS 341 LEC 003 to a schedule" })).toBeDisabled();
    await waitFor(() => expect(release).not.toBeNull());
    act(() => release?.());
    expect(await screen.findByRole("dialog", { name: "Add CS 341 LEC 003 to which schedule?" })).toBeInTheDocument();
  });

  it("says nothing was added when the schedules cannot be loaded", async () => {
    const toasts = spyOnToasts();
    server.use(http.get("*/api/schedules", () => HttpResponse.text("Internal Server Error", { status: 500 })));
    const { user } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        "Couldn’t load your Winter 2027 schedules, so CS 341 LEC 003 wasn’t added. Something went wrong on our side. Please try again.",
      ),
    );
    expect(screen.getByRole("button", { name: "Add CS 341 LEC 003 to a schedule" })).toBeEnabled();
  });

  it("leaves a failed first schedule to the data layer’s own message, and adds nothing", async () => {
    const toasts = spyOnToasts();
    const added = recordRequests("post", COURSES);
    server.use(http.post("*/api/schedules", () => HttpResponse.text("Internal Server Error", { status: 500 })));
    const { user } = renderSections([5845], { scenario: "empty" });
    await user.click(await scheduleButton("CS 341 LEC 002"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add CS 341 LEC 002 to a schedule" })).toBeEnabled());
    expect(added).toHaveLength(0);
    expect(toasts.success).not.toHaveBeenCalled();
    // One error toast, the data layer's; the kit does not repeat it.
    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
  });

  it("adds straight to the only schedule and names it (AS-02)", async () => {
    const toasts = spyOnToasts();
    const { user, backend } = renderSections([5891], { prepare: keepOnlyPlanA });
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Added CS 341 LEC 003 to Plan A.", expect.anything()));
    expect(sectionsIn(backend, 412)).toContain(5891);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the two ids and the section’s fields, and no dates (AS-10)", async () => {
    spyOnToasts();
    const added = recordRequests("post", COURSES);
    const { user } = renderSections([5891], { prepare: keepOnlyPlanA });
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(added).toHaveLength(1));
    expect(added[0]?.url.pathname).toBe("/api/schedules/412/courses");
    expect(added[0]?.body).toEqual({
      section_id: 5891,
      course_id: "CS 341",
      section_code: "LEC 003",
      professor: null,
      day_pattern: "TTh",
      start_time: "13:00",
      end_time: "14:20",
      location: null,
      seats_current: 57,
      seats_capacity: 81,
    });
  });

  it("stays pending until the schedule shows the section, then reads 'In Plan A' (CO-35)", async () => {
    spyOnToasts();
    // The first list request loads the page; the refetch after the add is held until released.
    const held = holdListRefetch();
    const added = recordRequests("post", COURSES);
    const { user } = renderSections([5891], { prepare: keepOnlyPlanA });
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(held.waiting()).toBe(true));
    expect(added).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Adding CS 341 LEC 003 to a schedule" })).toBeDisabled();
    held.release();
    expect(await screen.findByText("In Plan A")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /CS 341 LEC 003 to a schedule/ })).toBeNull();
  });

  it("keeps the keyboard’s place: focus moves from Schedule to the Remove that replaces it (G-21)", async () => {
    spyOnToasts();
    const { user } = renderSections([5891], { prepare: keepOnlyPlanA });
    (await scheduleButton("CS 341 LEC 003")).focus();
    await user.keyboard("{Enter}");
    const remove = await screen.findByRole("button", { name: "Remove CS 341 LEC 003 from Plan A" });
    await waitFor(() => expect(remove).toHaveFocus());
  });

  it("shows each warning the server sends as its own warning toast, for 8 seconds (AS-07)", async () => {
    const toasts = spyOnToasts();
    answer("post", COURSES, { added: true, warnings: ["CS 341 needs a tutorial.", "CS 341 LEC 003 is nearly full."] });
    const { user } = renderSections([5891], { prepare: keepOnlyPlanA });
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(toasts.warning).toHaveBeenCalledTimes(2));
    expect(toasts.warning.mock.calls).toEqual([
      ["CS 341 needs a tutorial.", { duration: 8000 }],
      ["CS 341 LEC 003 is nearly full.", { duration: 8000 }],
    ]);
  });

  it("says the section was added when the server saved it but answered with a body this page cannot read (release rehearsal, 2026-11-27)", async () => {
    const toasts = spyOnToasts();
    let backendOfPage: DemoBackend | null = null;
    server.use(
      http.post(COURSES, () => {
        // The server saves the section, then answers with a body the schema refuses.
        const db = backendOfPage?.db();
        const saved = db?.section("1271", "CS 341", 5891);
        if (db !== undefined && saved !== undefined) db.schedule(412)?.courses.push(snapshotSection(db.nextId("scheduleCourse"), saved, "addCourse"));
        return HttpResponse.json({ added: "yes" });
      }),
    );
    const { user, backend } = renderSections([5891], { prepare: keepOnlyPlanA });
    backendOfPage = backend;
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Added CS 341 LEC 003 to Plan A.", expect.anything()));
    expect(toasts.error).not.toHaveBeenCalled();
    expect(await screen.findByText("In Plan A")).toBeInTheDocument();
  });

  it("says the section is already there on a 409 (AS-08)", async () => {
    const toasts = spyOnToasts();
    answer("post", COURSES, { detail: "Already in schedule" }, 409);
    const { user } = renderSections([5891], { prepare: keepOnlyPlanA });
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(toasts.info).toHaveBeenCalledWith("CS 341 LEC 003 is already in Plan A."));
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("explains a section from another term in plain words, never the backend’s code (AS-09)", async () => {
    const toasts = spyOnToasts();
    // A class number the term's table does not hold: the demo backend answers 400 term_mismatch,
    // with "(1271)" in its own sentence, as production does.
    const { user, backend } = renderKit(
      <SectionList term={WINTER_2027} label="Sections" sections={[{ ...section(5891), classNumber: 990001 }]} />,
      { prepare: keepOnlyPlanA },
    );
    await user.click(await scheduleButton("CS 341 LEC 003"));

    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(TERM_MISMATCH_MESSAGE));
    expect(toasts.error).toHaveBeenCalledTimes(1);
    expect(sectionsIn(backend, 412)).not.toContain(990001);
  });

  it("offers 'View schedule' on the success toast, which opens that schedule (AS-14)", async () => {
    const toasts = spyOnToasts();
    const { user, address } = renderSections([5891], { prepare: keepOnlyPlanA });
    await user.click(await scheduleButton("CS 341 LEC 003"));
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());

    const action = toasts.success.mock.calls[0]?.[1]?.action;
    expect(action?.label).toBe("View schedule");
    act(() => action?.onClick());
    expect(address()).toBe("/app/schedule?schedule=412");
  });
});

describe("add to schedule: the dialog, with two schedules or more (BUG-64)", () => {
  it("asks which schedule, lists each with its size and the term’s name, and adds to the one chosen (AS-03, AS-06)", async () => {
    const toasts = spyOnToasts();
    const { user, backend } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));

    const dialog = await screen.findByRole("dialog", { name: "Add CS 341 LEC 003 to which schedule?" });
    expect(within(dialog).getByText("Your Winter 2027 schedules.")).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("1271");
    // The newest schedule, Plan A, is chosen first.
    expect(within(dialog).getByRole("radio", { name: /Plan A\s*7 sections/ })).toBeChecked();
    await user.click(within(dialog).getByRole("radio", { name: /Backup \(mostly online\)\s*5 sections/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add to Backup (mostly online)" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toasts.success).toHaveBeenCalledWith("Added CS 341 LEC 003 to Backup (mostly online).", expect.anything());
    expect(sectionsIn(backend, 418)).toContain(5891);
    expect(sectionsIn(backend, 412)).not.toContain(5891);
    // The Schedule button that opened the dialog is still the row's action (Plan A is the plan shown),
    // and focus is back on it.
    await waitFor(() => expect(screen.getByRole("button", { name: "Add CS 341 LEC 003 to a schedule" })).toHaveFocus());
  });

  it("hands focus to the row’s Remove after adding to the plan the rows are checked against", async () => {
    spyOnToasts();
    const { user } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add to Plan A" }));

    const remove = await screen.findByRole("button", { name: "Remove CS 341 LEC 003 from Plan A" });
    await waitFor(() => expect(remove).toHaveFocus());
  });

  it("creates 'Schedule 3' from 'New schedule' and adds to it (AS-04)", async () => {
    const toasts = spyOnToasts();
    const created = recordRequests("post", "*/api/schedules");
    const { user, backend } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("radio", { name: /New schedule/ }));
    expect(within(dialog).getByText("Called Schedule 3; rename it on the Schedule page.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Create Schedule 3 and add" }));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Created Schedule 3 and added CS 341 LEC 003.", expect.anything()));
    expect(created.map((request) => request.body)).toEqual([{ name: "Schedule 3", term: "1271" }]);
    const made = backend.db().account.schedules.find((schedule) => schedule.name === "Schedule 3");
    expect(made === undefined ? [] : sectionsIn(backend, made.id)).toEqual([5891]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says the new schedule exists when the add into it fails (AS-13, BUG-36)", async () => {
    const toasts = spyOnToasts();
    server.use(http.post(COURSES, () => HttpResponse.text("Internal Server Error", { status: 500 })));
    const { user, backend } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("radio", { name: /New schedule/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create Schedule 3 and add" }));

    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        "Created Schedule 3, but CS 341 LEC 003 wasn’t added. Something went wrong on our side. Please try again.",
      ),
    );
    expect(backend.db().account.schedules.some((schedule) => schedule.name === "Schedule 3")).toBe(true);
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it("says the new schedule was made, never that it failed, when neither its answer nor the list can be read", async () => {
    const toasts = spyOnToasts();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const added = recordRequests("post", COURSES);
    let made = false;
    server.use(
      // The same backend change in the create answer and in the list read again: a total the schema refuses.
      http.post("*/api/schedules", () => {
        made = true;
        return HttpResponse.json({ id: 990, name: "Schedule 3", term: "1271", courses: [], total_credits: "unknown", conflicts: [], warnings: [], commutes: [] });
      }),
      http.get("*/api/schedules", () => (made ? HttpResponse.json([{ id: 990, name: "Schedule 3", total_credits: "unknown" }]) : undefined)),
    );
    const { user } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("radio", { name: /New schedule/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create Schedule 3 and add" }));

    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith("Created Schedule 3, but CS 341 LEC 003 wasn’t added. Add it to Schedule 3 once your schedules load."),
    );
    expect(added).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels without adding from Escape, Cancel and the scrim, and gives focus back to the button (AS-05, AS-06)", async () => {
    const added = recordRequests("post", COURSES);
    const { user } = renderSections([5891]);
    const button = await scheduleButton("CS 341 LEC 003");

    await user.click(button);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(button).toHaveFocus());

    await user.click(button);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(button);
    // The scrim is drawn behind the dialog's frame, which lets pointer events through to it.
    const scrim = (await screen.findByRole("dialog")).parentElement?.previousElementSibling;
    expect(scrim).toHaveAttribute("data-state", "open");
    if (scrim instanceof HTMLElement) await user.click(scrim);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(added).toHaveLength(0);
  });

  it("keeps focus inside and moves through the choices with the arrow keys", async () => {
    const { user } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    within(dialog).getByRole("radio", { name: /Plan A/ }).focus();
    await user.keyboard("{ArrowDown}");
    expect(within(dialog).getByRole("radio", { name: /Backup/ })).toHaveFocus();
    expect(within(dialog).getByRole("radio", { name: /Backup/ })).toBeChecked();
    for (let step = 0; step < 6; step += 1) await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("warns, for each schedule, what the section would clash with there", async () => {
    const { user } = renderSections([3104]);
    await user.click(await scheduleButton("ECON 101 LEC 001"));
    const dialog = await screen.findByRole("dialog");
    const planA = within(dialog).getByRole("radio", { name: /Plan A/ });
    expect(planA).toHaveTextContent(/Clashes with\s*MATH 135 LEC 001\s*·?\s*Mon Wed\s*13:30–14:20/);
    expect(within(dialog).getByRole("radio", { name: /Backup/ })).not.toHaveTextContent("Clashes with");
  });

  it("shows a schedule that already holds the section without offering it, and notes a second lecture", async () => {
    // CS 341 LEC 002 is in Backup; the active plan here is Plan A, so its row offers Schedule.
    const { user } = renderSections([5845]);
    await user.click(await scheduleButton("CS 341 LEC 002"));
    const dialog = await screen.findByRole("dialog");
    const backup = within(dialog).getByRole("radio", { name: /Backup/ });
    expect(backup).toBeDisabled();
    expect(backup).toHaveAttribute("aria-disabled", "true");
    expect(backup).toHaveTextContent("Has CS 341 LEC 002 already");
    expect(within(dialog).getByRole("radio", { name: /Plan A/ })).toHaveTextContent("Already has CS 341 LEC 001, another lecture.");

    // The arrow keys pass over it: from Plan A the next choice is a new schedule.
    within(dialog).getByRole("radio", { name: /Plan A/ }).focus();
    await user.keyboard("{ArrowDown}");
    expect(within(dialog).getByRole("radio", { name: /New schedule/ })).toBeChecked();
    expect(backup).not.toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Create Schedule 3 and add" })).toBeInTheDocument();
  });

  it("lists the same live schedules the Schedule page uses, for the selected term (AS-12)", async () => {
    const lists = recordRequests("get", "*/api/schedules");
    const { user, backend, queryClient } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("radio")).toHaveLength(3);

    // A schedule made in another tab, then the list refetched as the Schedule page would.
    const db = backend.db();
    db.account.schedules.unshift({ id: 990, name: "From another tab", term: "1271", createdAt: db.nowMicros(), courses: [] });
    await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.scheduleList("1271") }));
    expect(await within(dialog).findByRole("radio", { name: /From another tab\s*0 sections/ })).toBeInTheDocument();
    expect(lists.every((request) => request.url.searchParams.get("term") === "1271")).toBe(true);
  });

  it("is one dialog that stays mounted while the list behind it updates (BUG-64)", async () => {
    const { user, queryClient } = renderSections([5891]);
    await user.click(await scheduleButton("CS 341 LEC 003"));
    const dialog = await screen.findByRole("dialog");
    await act(() => queryClient.invalidateQueries());
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});
