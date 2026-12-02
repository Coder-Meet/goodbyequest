import { screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { LiveSeats } from "@/domain/course";
import { toSeats } from "@/domain/seats";
import type { Section } from "@/domain/section";
import { PlanPreferencesProvider } from "../plan/useActivePlan";
import { renderKit, spyOnToasts, WINTER_2027 } from "../testing/renderKit";
import { earlierCs135, live, numericCs341, section, withSeats } from "../testing/sections";
import { SectionList, type SectionListProps } from "./SectionList";

/** Plan A (412) is the active plan in these tests, as it is the demo account's newest schedule. */
const planA = { activeScheduleId: () => 412 };

function WithPlanA({ children }: { children: ReactNode }) {
  return <PlanPreferencesProvider value={planA}>{children}</PlanPreferencesProvider>;
}

function renderList(props: Partial<SectionListProps> & { sections: readonly Section[] }, options?: Parameters<typeof renderKit>[1]) {
  return renderKit(
    <WithPlanA>
      <SectionList term={WINTER_2027} label="Sections" {...props} />
    </WithPlanA>,
    options,
  );
}

function rowOf(classNumber: number): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[role="row"][data-class-number="${classNumber}"]`);
  if (row === null) throw new Error(`No row for class ${classNumber}`);
  return row;
}

const visibleClassNumbers = () =>
  [...document.querySelectorAll('[role="row"][data-class-number]')].map((row) => Number(row.getAttribute("data-class-number")));

/** The rows show plan and watch states once the schedules and the watchlist have loaded. */
const loaded = () => screen.findAllByText("Watching");

describe("SectionRow, as SectionList draws it", () => {
  it("shows the type, class number, days and time, room and instructor, seats and status (CO-29)", async () => {
    renderList({ sections: [section(5845)] });
    const row = rowOf(5845);
    expect(within(row).getByText("LEC 002")).toBeInTheDocument();
    expect(within(row).getByText("5845")).toBeInTheDocument();
    expect(within(row).getByText("Tue Thu")).toBeInTheDocument();
    expect(within(row).getByText("11:30–12:50")).toBeInTheDocument();
    expect(within(row).getByText("Not posted")).toBeInTheDocument();
    expect(within(row).getByText("69 of 81 seats taken")).toBeInTheDocument();
    expect(within(row).getByText("Open")).toBeInTheDocument();
    expect(await within(row).findByRole("button", { name: "Add CS 341 LEC 002 to a schedule" })).toBeInTheDocument();
  });

  it("names the instructor and says 'Room TBA' when only the room is missing (CO-29, earlier format)", () => {
    renderList({ sections: earlierCs135.slice(0, 1) });
    expect(within(rowOf(5956)).getByText("Zahra Ahmed")).toBeInTheDocument();
    expect(within(rowOf(5956)).getByText("Room TBA")).toBeInTheDocument();
  });

  it("draws the sparse Winter 2027 rows honestly: no instructor, room 'UW U', online with no time (CO-30)", () => {
    renderList({ sections: [section(5607), section(6096)] });
    expect(within(rowOf(5607)).getByText("Not posted")).toBeInTheDocument();
    expect(within(rowOf(6096)).getByText("Online")).toBeInTheDocument();
    expect(within(rowOf(6096)).getByText("Instructor TBA")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/null|UW U|ONLN/);
    expect(screen.getByText("Rooms and instructors are not posted yet.")).toBeInTheDocument();
  });

  it("renders the number-only format as 'Sec 101' with no invented type, and days without a time as 'time TBA' (CO-30)", () => {
    const [lecture] = numericCs341;
    const untimed: Section = { ...(lecture ?? section(5607)), time: null, meeting: "daysOnly" };
    renderList({ sections: [untimed, ...numericCs341.slice(1, 2)] });
    expect(within(rowOf(5607)).getByText("Sec 1")).toBeInTheDocument();
    expect(within(rowOf(5607)).getByText("time TBA")).toBeInTheDocument();
    expect(within(rowOf(5997)).getByText("Sec 101")).toBeInTheDocument();
    expect(document.querySelector('[title="Tutorial"]')).toBeNull();
  });

  it("reads 0/0 as 'Seats N/A' and offers no Watch (CO-31)", async () => {
    renderList({ sections: [withSeats(section(6237), 0, 0), section(4904)] });
    await loaded();
    expect(within(rowOf(6237)).getByText("Seats N/A")).toBeInTheDocument();
    expect(within(rowOf(6237)).queryByRole("button", { name: /^Watch/ })).toBeNull();
  });

  it("tells full, nearly full and open apart by word and mark, with over-enrolment full (CO-32)", () => {
    renderList({ sections: [section(6237), section(5607), section(5845), withSeats(section(5891), 127, 125)] });
    expect(within(rowOf(6237)).getByText("Full")).toBeInTheDocument();
    expect(within(rowOf(5607)).getByText("Nearly full")).toBeInTheDocument();
    expect(within(rowOf(5845)).getByText("Open")).toBeInTheDocument();
    expect(within(rowOf(5891)).getByText("Full")).toBeInTheDocument();
    const tones = [6237, 5607, 5845].map((n) => rowOf(n).querySelector("[data-tone]")?.getAttribute("data-tone"));
    expect(tones).toEqual(["full", "nearlyFull", "open"]);
  });

  it("gives every unplanned row a Schedule button and Watch only on full ones (CO-33)", async () => {
    renderList({ sections: [section(6237), section(5845), section(5607)] });
    await loaded();
    expect(within(rowOf(6237)).getByRole("button", { name: "Watch CS 479 LEC 002" })).toBeInTheDocument();
    expect(within(rowOf(6237)).getByRole("button", { name: "Add CS 479 LEC 002 to a schedule" })).toBeInTheDocument();
    expect(within(rowOf(5845)).queryByRole("button", { name: /^Watch/ })).toBeNull();
    expect(within(rowOf(5845)).getByRole("button", { name: "Add CS 341 LEC 002 to a schedule" })).toBeInTheDocument();
  });

  it("keys rows by class number, so two sections with the same code both render (CO-37)", () => {
    const twin: Section = { ...section(6073), classNumber: 6355 };
    renderList({ sections: [section(6073), twin] });
    expect(visibleClassNumbers()).toEqual([6073, 6355]);
    expect(screen.getAllByText("LEC 001")).toHaveLength(2);
  });
});

describe("rows against the active plan (DESIGN-SPEC m.2)", () => {
  it("prints 'In Plan A' with the course’s swatch and a quiet Remove instead of Schedule", async () => {
    renderList({ sections: [section(5607), section(5845)] });
    const remove = await within(rowOf(5607)).findByRole("button", { name: "Remove CS 341 LEC 001 from Plan A" });
    expect(remove).toBeInTheDocument();
    expect(within(rowOf(5607)).getByText("In Plan A")).toBeInTheDocument();
    expect(within(rowOf(5607)).queryByRole("button", { name: /to a schedule/ })).toBeNull();
  });

  it("warns before adding a section that clashes with the plan, and ties the warning to the button", async () => {
    renderList({ sections: [section(3104)] });
    const add = await within(rowOf(3104)).findByRole("button", { name: "Add ECON 101 LEC 001 to a schedule" });
    await waitFor(() => expect(add).toHaveAccessibleDescription(/^Clashes with MATH 135 LEC 001\s+Mon Wed 13:30–14:20$/));
  });

  it("prints a planned section’s own conflict with its number and a way to fix it in the schedule", async () => {
    const { user, address } = renderList({ sections: [section(8503)] });
    const fix = await within(rowOf(8503)).findByRole("link", { name: "Fix it in Plan A" });
    expect(within(rowOf(8503)).getByText("01")).toBeInTheDocument();
    expect(within(rowOf(8503)).getByText("Overlaps")).toBeInTheDocument();
    expect(within(rowOf(8503)).getByText("MATH 135 TUT 101")).toBeInTheDocument();
    await user.click(fix);
    expect(address()).toBe("/app/schedule?schedule=412");
  });

  it("checks against the newest schedule when nothing says which one the student had open", async () => {
    renderKit(<SectionList term={WINTER_2027} label="Sections" sections={[section(5845), section(5607)]} />);
    // CS 341 LEC 001 is in Plan A, the demo account's newest schedule; LEC 002 is in the older Backup.
    expect(await within(rowOf(5607)).findByText("In Plan A")).toBeInTheDocument();
    expect(within(rowOf(5845)).getByRole("button", { name: "Add CS 341 LEC 002 to a schedule" })).toBeInTheDocument();
  });

  it("checks against the schedule the student had open, when it is not the newest", async () => {
    renderKit(
      <PlanPreferencesProvider value={{ activeScheduleId: () => 418 }}>
        <SectionList term={WINTER_2027} label="Sections" sections={[section(5845), section(5607)]} />
      </PlanPreferencesProvider>,
    );
    expect(await within(rowOf(5845)).findByText("In Backup (mostly online)")).toBeInTheDocument();
    expect(within(rowOf(5607)).getByRole("button", { name: "Add CS 341 LEC 001 to a schedule" })).toBeInTheDocument();
  });

  it("takes a section out of the plan at once, says so, and puts it back with Undo", async () => {
    const toasts = spyOnToasts();
    const { user, backend } = renderList({ sections: [section(5607)] });
    await user.click(await within(rowOf(5607)).findByRole("button", { name: "Remove CS 341 LEC 001 from Plan A" }));
    expect(within(rowOf(5607)).getByRole("button", { name: "Add CS 341 LEC 001 to a schedule" })).toBeInTheDocument();
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Removed CS 341 LEC 001 from Plan A.", expect.anything()));
    const planA = () => backend.db().schedule(412)?.courses.map((course) => course.sectionId) ?? [];
    expect(planA()).not.toContain(5607);

    // The keyboard's place moves to the Schedule button that took Remove's place.
    expect(within(rowOf(5607)).getByRole("button", { name: "Add CS 341 LEC 001 to a schedule" })).toHaveFocus();

    const undo = toasts.success.mock.calls[0]?.[1]?.action;
    expect(undo?.label).toBe("Undo");
    undo?.onClick();
    await waitFor(() => expect(planA()).toContain(5607));
    expect(await within(rowOf(5607)).findByText("In Plan A")).toBeInTheDocument();
  });
});

describe("taking sections out of the plan", () => {
  it("settles each removal on its own when two rows are taken out one after the other", async () => {
    const toasts = spyOnToasts();
    const { user, backend } = renderList({ sections: [section(5607), section(5997)] });
    await user.click(await within(rowOf(5607)).findByRole("button", { name: "Remove CS 341 LEC 001 from Plan A" }));
    await user.click(within(rowOf(5997)).getByRole("button", { name: "Remove CS 341 TUT 101 from Plan A" }));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledTimes(2));
    expect(toasts.success.mock.calls.map(([message]) => message)).toEqual([
      "Removed CS 341 LEC 001 from Plan A.",
      "Removed CS 341 TUT 101 from Plan A.",
    ]);
    const planA = backend.db().schedule(412)?.courses.map((course) => course.sectionId) ?? [];
    expect(planA).not.toContain(5607);
    expect(planA).not.toContain(5997);
    expect(within(rowOf(5607)).getByRole("button", { name: "Add CS 341 LEC 001 to a schedule" })).toBeEnabled();
    expect(within(rowOf(5997)).getByRole("button", { name: "Add CS 341 TUT 101 to a schedule" })).toBeEnabled();
  });
});

describe("SectionList", () => {
  it("shows the first rows in UW’s order and opens the rest with 'Show all 9' (CO-28)", async () => {
    const { user } = renderList({ sections: [...live.cs341].reverse(), maxVisible: 2 });
    expect(visibleClassNumbers()).toEqual([5607, 5845]);
    expect(screen.getByRole("columnheader", { name: "Section" }).parentElement).toHaveClass("sr-only");

    await user.click(screen.getByRole("button", { name: "Show all 9" }));
    expect(visibleClassNumbers()).toEqual([5607, 5845, 5891, 5945, 5997, 5998, 5999, 6000, 5912]);
    // A Courses list is one run of rows; only the course page groups them under type heads.
    expect(screen.queryByText("Lectures")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Section" }).parentElement).not.toHaveClass("sr-only");

    await user.click(screen.getByRole("button", { name: "Show 2" }));
    expect(visibleClassNumbers()).toEqual([5607, 5845]);
  });

  it("lets the page own the expansion and the toggle (Courses puts it in the course row)", () => {
    renderList({ sections: live.cs341, maxVisible: 2, expanded: true, toggle: "none", id: "cs341-sections" });
    expect(visibleClassNumbers()).toHaveLength(9);
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
    expect(screen.getByRole("table", { name: "Sections" })).toHaveAttribute("id", "cs341-sections");
  });

  it("groups the course page’s table by type, with the shape, word and count", () => {
    renderList({ sections: live.cs341, variant: "detail" });
    const heads = screen
      .getAllByRole("row")
      .filter((row) => !row.hasAttribute("data-class-number") && within(row).queryAllByRole("columnheader").length === 0);
    expect(heads.map((row) => row.textContent)).toEqual(["Lectures 4", "Tutorials 4", "Test 1"]);
  });

  it("puts live seats in place of the stored ones and marks them with the dashed rules", () => {
    const liveSeats: LiveSeats = { byClassNumber: new Map([[5607, toSeats(81, 81)]]), isLive: true, refreshedAt: new Date() };
    const { container } = renderList({ sections: live.cs341.slice(0, 2), variant: "detail", live: liveSeats });
    expect(within(rowOf(5607)).getByText("81 of 81 seats taken")).toBeInTheDocument();
    expect(within(rowOf(5607)).getByText("Full")).toBeInTheDocument();
    expect(within(rowOf(5845)).getByText("69 of 81 seats taken")).toBeInTheDocument();
    expect(container.querySelector(".border-dashed")).not.toBeNull();
  });

  it("keeps the stored seats and draws no live rules when the seats call did not answer live", () => {
    const stored: LiveSeats = { byClassNumber: new Map(), isLive: false, refreshedAt: null };
    const { container } = renderList({ sections: live.cs341.slice(0, 1), variant: "detail", live: stored, refreshing: true });
    expect(within(rowOf(5607)).getByText("73 of 81 seats taken")).toBeInTheDocument();
    expect(container.querySelector(".border-dashed")).toBeNull();
    expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "true");
  });

  it("renders nothing for a course with no sections: the page says 'Not offered' itself", () => {
    const { container } = renderList({ sections: [] });
    expect(container.querySelector('[role="table"]')).toBeNull();
  });
});
