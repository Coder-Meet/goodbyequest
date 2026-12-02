import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { queryKeys } from "@/api";
import type { RawSchedule, RawWatchlistItem } from "@/demo/contract";
import type { Schedule } from "@/domain";
import { buildSchedule, buildWatchlistItem } from "@/test/factories";
import { server } from "@/test/server";
import { messageOverlayStore } from "../overlay/messageOverlayStore";
import { proposal, scheduleEntry, swapProposal } from "../testing/proposals";
import { renderKit } from "../testing/renderKit";
import { ProposalCard, type ProposalCardProps } from "./ProposalCard";

const term = { code: "1271", label: "Winter 2027" };
const KEY = "chat:9001";

const planA = (courses = [scheduleEntry({ section_id: 5607, section_code: "LEC 001" })]): RawSchedule => buildSchedule({ id: 412, name: "Plan A", courses });
const backup = buildSchedule({ id: 418, name: "Backup (mostly online)", courses: [] });
const mathLecture = scheduleEntry({
  schedule_course_id: 2,
  section_id: 5646,
  course_id: "MATH 135",
  section_code: "LEC 001",
  day_pattern: "MWF",
  start_time: "13:30:00",
  end_time: "14:20:00",
});

const changesSchema = z.object({ changes: z.array(z.object({ action: z.string(), section_id: z.number(), old_section_id: z.number().nullable() })) });

/** One change's verdict; `code` is the live backend's (5806acd), such as "not_saved" or "term_mismatch". */
type Verdict = { success: true } | { success: false; error: string; code?: string };

/**
 * The two schedule routes the card uses, with state: GET answers the current lists, and
 * apply-changes records what was sent and answers with the verdicts given (all succeed by default)
 * and the schedule after them, once `hold` (when given) has settled.
 */
function scheduleBackend(initial: RawSchedule[]) {
  let lists = initial;
  const gets: URL[] = [];
  const applied: { scheduleId: number; changes: z.infer<typeof changesSchema>["changes"] }[] = [];
  let verdicts: ((index: number) => Verdict) | null = null;
  let failWith: Response | null = null;
  let after: RawSchedule | null = null;
  let hold: Promise<void> | null = null;
  server.use(
    http.get("*/api/schedules", ({ request }) => {
      gets.push(new URL(request.url));
      return HttpResponse.json(lists);
    }),
    http.post("*/api/schedules/:id/apply-changes", async ({ request, params }) => {
      const { changes } = changesSchema.parse(await request.json());
      const scheduleId = Number(params.id);
      applied.push({ scheduleId, changes });
      if (hold !== null) await hold;
      if (failWith !== null) return failWith.clone();
      const schedule = after ?? lists.find((candidate) => candidate.id === scheduleId) ?? planA();
      lists = lists.map((candidate) => (candidate.id === scheduleId ? schedule : candidate));
      return HttpResponse.json({
        applied: changes.map((change, index) => ({ action: change.action, course_id: "CS 341", ...(verdicts?.(index) ?? { success: true }) })),
        schedule,
      });
    }),
  );
  return {
    gets,
    applied,
    setLists: (next: RawSchedule[]) => {
      lists = next;
    },
    answer: (next: { verdicts?: (index: number) => Verdict; schedule?: RawSchedule; failWith?: Response; hold?: Promise<void> }) => {
      verdicts = next.verdicts ?? null;
      after = next.schedule ?? null;
      failWith = next.failWith ?? null;
      hold = next.hold ?? null;
    },
  };
}

function card(props: Partial<ProposalCardProps> = {}) {
  return (
    <ProposalCard
      overlayKey={KEY}
      proposals={[swapProposal(), proposal({ section_id: 5998, section_code: "TUT 102", day_pattern: "F", start_time: "11:30", end_time: "12:20" })]}
      term={term}
      target={{ kind: "choose", defaultScheduleId: null }}
      {...props}
    />
  );
}

const group = (name: string | RegExp = "Proposed changes") => screen.findByRole("group", { name });

/** The Apply button once the schedules have loaded and it is on. */
async function applyButton(container: HTMLElement | Promise<HTMLElement>, name: string) {
  const button = await within(await container).findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}
const rowsOf = (container: HTMLElement) => within(within(container).getByRole("list", { name: "Changes" })).getAllByRole("listitem");

// Radix Select scrolls and captures pointers, which jsdom does not implement.
const JSDOM_GAPS = ["scrollIntoView", "hasPointerCapture", "releasePointerCapture"] as const;
const originals = JSDOM_GAPS.map((name) => [name, Object.getOwnPropertyDescriptor(Element.prototype, name)] as const);
beforeAll(() => {
  for (const name of JSDOM_GAPS) {
    Object.defineProperty(Element.prototype, name, { configurable: true, writable: true, value: name === "hasPointerCapture" ? () => false : () => undefined });
  }
});
afterAll(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor === undefined) Reflect.deleteProperty(Element.prototype, name);
    else Object.defineProperty(Element.prototype, name, descriptor);
  }
});

describe("ProposalCard: target and rows", () => {
  it("is titled with its count and lists each change with its action, codes, time, class and seats (PC-01, PC-05, PC-06)", async () => {
    scheduleBackend([planA(), backup]);
    renderKit(card());
    const proposals = await group();
    expect(within(proposals).getByText("Proposed changes (2)")).toBeInTheDocument();
    const [swap, add] = rowsOf(proposals);
    expect(swap).toHaveTextContent("P1");
    expect(swap).toHaveTextContent("SwapCS 341 LEC 001 → LEC 003");
    expect(swap?.querySelector('svg[data-icon="swap"]')).not.toBeNull();
    expect(swap).toHaveTextContent("Tue Thu13:00–14:20 · class 5891 · 57/90 Open");
    expect(add).toHaveTextContent("AddCS 341 TUT 102");
    expect(add).toHaveTextContent("Least full lecture section.");
  });

  it("shows the professor only when known, hides seats when capacity is 0, and never prints negative seats (PC-06, PC-07, BUG-66)", async () => {
    scheduleBackend([planA()]);
    renderKit(
      card({
        proposals: [
          proposal({ professor: "Trevor Brown", seats_current: 127, seats_capacity: 125 }),
          proposal({ section_id: 5998, professor: "TBA", seats_current: 0, seats_capacity: 0 }),
        ],
      }),
    );
    const [over, unknown] = rowsOf(await group());
    expect(over).toHaveTextContent("Trevor Brown · 127/125 Full");
    expect(over?.textContent).not.toMatch(/-\d/);
    expect(unknown).not.toHaveTextContent("TBA");
    expect(unknown).not.toHaveTextContent("0/0");
  });

  it("loads the term’s schedules once, then targets the schedule the card was made for, and keeps that choice (PC-02, PC-03, BUG-45)", async () => {
    const backend = scheduleBackend([planA(), backup]);
    renderKit(
      <>
        {card({ target: { kind: "choose", defaultScheduleId: 418 } })}
        <ProposalCard overlayKey="chat:9002" proposals={[proposal()]} term={term} target={{ kind: "choose", defaultScheduleId: null }} />
      </>,
    );
    expect(await screen.findAllByText("Loading schedules…")).toHaveLength(2);
    const [first, second] = await screen.findAllByRole("combobox", { name: "Schedule to change, Winter 2027" });
    expect(first).toHaveTextContent("Backup (mostly online)");
    expect(second).toHaveTextContent("Plan A");
    expect(backend.gets).toHaveLength(1);
    expect(backend.gets[0]?.searchParams.get("term")).toBe("1271");
    await waitFor(() => expect(messageOverlayStore.getState().entries[KEY]?.card.targetScheduleId).toBe(418));
  });

  it("lets the student pick another of the term’s schedules, under the term’s label", async () => {
    scheduleBackend([planA(), backup]);
    const { user } = renderKit(card());
    const trigger = await screen.findByRole("combobox", { name: "Schedule to change, Winter 2027" });
    expect(trigger).toHaveTextContent("Plan A");
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Winter 2027 schedules")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Backup (mostly online)" }));
    await waitFor(() => expect(trigger).toHaveTextContent("Backup (mostly online)"));
    expect(messageOverlayStore.getState().entries[KEY]?.card.targetScheduleId).toBe(418);
  });

  it("asks for the list once for a student with no schedules, and offers to create one named after the term (PC-03, PC-04, BUG-02)", async () => {
    const backend = scheduleBackend([]);
    let created: unknown = null;
    server.use(
      http.post("*/api/schedules", async ({ request }) => {
        created = await request.json();
        const made = buildSchedule({ id: 501, name: "Winter 2027", courses: [] });
        backend.setLists([made]);
        return HttpResponse.json(made);
      }),
    );
    const { user } = renderKit(card());
    const proposals = await group();
    expect(await within(proposals).findByText("No Winter 2027 schedule yet")).toBeInTheDocument();
    expect(within(proposals).getByText(/You have no Winter 2027 schedule to apply these to\./)).toBeInTheDocument();
    expect(within(proposals).getByRole("button", { name: /Apply 2 changes/ })).toBeDisabled();
    expect(within(proposals).getByText("Create a schedule first")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(backend.gets).toHaveLength(1);
    await user.click(within(proposals).getByRole("button", { name: "Create a schedule" }));
    expect(await within(proposals).findByText("Winter 2027", { selector: "p *, p" })).toBeInTheDocument();
    expect(created).toEqual({ name: "Winter 2027", term: "1271" });
    expect(within(proposals).getByRole("button", { name: "Apply 2 changes" })).toBeEnabled();
  });

  it("says when the schedules did not load and retries on request", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/schedules", () => {
        calls += 1;
        return calls === 1 ? HttpResponse.text("Internal Server Error", { status: 500 }) : HttpResponse.json([planA()]);
      }),
    );
    const { user } = renderKit(card());
    const proposals = await group();
    expect(await within(proposals).findByText("Your schedules didn’t load.")).toBeInTheDocument();
    expect(within(proposals).getByText("Your schedules didn’t load")).toBeInTheDocument();
    await user.click(within(proposals).getByRole("button", { name: "Retry" }));
    expect(await within(proposals).findByText("Plan A")).toBeInTheDocument();
  });

  it("opens one row’s details at a time, and keeps the same proposal open when a row above it goes (PC-08, PC-09)", async () => {
    scheduleBackend([planA()]);
    const { user } = renderKit(card({ proposals: [proposal({ section_id: 5998, section_code: "TUT 102" }), swapProposal()] }));
    const proposals = await group();
    const [, swap] = rowsOf(proposals);
    await user.click(within(swap ?? proposals).getByRole("button", { name: "Details" }));
    const details = within(swap ?? proposals).getByRole("button", { name: "Hide details" });
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(swap).toHaveTextContent("CourseAlgorithms");
    expect(swap).toHaveTextContent("Class5891");
    expect(swap).toHaveTextContent("TypeLecture");
    expect(swap).toHaveTextContent("RoomOn campus, not posted yet");
    expect(swap).toHaveTextContent("ReplacesLEC 001, Tue Thu 10:00–11:20");
    await user.click(within(rowsOf(proposals)[0] ?? proposals).getByRole("button", { name: "Details" }));
    expect(within(rowsOf(proposals)[1] ?? proposals).getByRole("button", { name: "Details" })).toHaveAttribute("aria-expanded", "false");
    await user.click(within(rowsOf(proposals)[1] ?? proposals).getByRole("button", { name: "Details" }));
    await user.click(screen.getByRole("button", { name: "Remove P1 from this proposal" }));
    const [left] = rowsOf(proposals);
    expect(left).toHaveTextContent("P2");
    expect(within(left ?? proposals).getByRole("button", { name: "Hide details" })).toBeInTheDocument();
  });

  it("removes rows with a visible control, dismisses the card with the last one, and remembers both (PC-10, PC-11)", async () => {
    scheduleBackend([planA()]);
    const { user, unmount } = renderKit(card());
    await group();
    await user.click(screen.getByRole("button", { name: "Remove P1 from this proposal" }));
    expect(screen.getByText("Proposed changes (1)")).toBeInTheDocument();
    unmount();
    const again = renderKit(card());
    expect(await group()).toHaveTextContent("Proposed changes (1)");
    expect(screen.queryByText(/LEC 001 → LEC 003/)).toBeNull();
    await again.user.click(screen.getByRole("button", { name: "Remove P2 from this proposal" }));
    expect(screen.queryByRole("group", { name: "Proposed changes" })).toBeNull();
    expect(messageOverlayStore.getState().entries[KEY]?.card.dismissed).toBe(true);
  });

  it("stays dismissed after Dismiss, also when it is drawn again (PC-16)", async () => {
    scheduleBackend([planA()]);
    const { user, unmount } = renderKit(card());
    await user.click(within(await group()).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("group")).toBeNull();
    unmount();
    renderKit(card());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("shows a change it cannot make as unsupported, never sends it, and never breaks (PC-17, BUG-07)", async () => {
    const backend = scheduleBackend([planA()]);
    const { user } = renderKit(card({ proposals: [swapProposal(), proposal({ action: "replace", section_id: 5998, section_code: "TUT 101" })] }));
    const proposals = await group();
    const [, unsupported] = rowsOf(proposals);
    expect(unsupported).toHaveTextContent("Unsupported change");
    // The row names the model's own word for the change (m.10).
    expect(unsupported).toHaveTextContent("The advisor sent this as “replace”.");
    expect(unsupported).toHaveTextContent("so P2 is left out and isn’t sent");
    expect(within(proposals).getByText("P2 is left out.")).toBeInTheDocument();
    await user.click(await applyButton(proposals, "Apply 1 change"));
    const applied = await group("Applied changes");
    expect(rowsOf(applied)[1]).toHaveTextContent("Unsupported change");
    expect(backend.applied[0]?.changes.map((change) => change.action)).toEqual(["swap"]);
  });

  it("prints how old a kept reply’s seat counts are, and nothing while they are fresh (BUG-45)", async () => {
    scheduleBackend([planA()]);
    const { unmount } = renderKit(card({ proposals: [swapProposal()], proposedAt: new Date(2026, 10, 16, 10, 23) }));
    expect(rowsOf(await group())[0]).toHaveTextContent("57/90 Open on 16 Nov");
    unmount();
    renderKit(card({ proposals: [swapProposal()], proposedAt: new Date() }));
    const [fresh] = rowsOf(await group());
    expect(fresh).toHaveTextContent("57/90 Open");
    expect(fresh).not.toHaveTextContent(/Open (at|on) /);
  });

  it("checks each change against the target schedule: what fits, what clashes, and second sections (spec m.2)", async () => {
    scheduleBackend([
      buildSchedule({
        id: 412,
        name: "Plan A",
        courses: [
          scheduleEntry({ section_id: 5607, section_code: "LEC 001" }),
          scheduleEntry({ schedule_course_id: 3, section_id: 5997, section_code: "TUT 101", day_pattern: "F", start_time: "10:30:00", end_time: "11:20:00" }),
          mathLecture,
        ],
        conflicts: ["CS 479 (003) conflicts with MATH 135 (101) on M"],
      }),
    ]);
    renderKit(
      card({ proposals: [proposal(), proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" })] }),
    );
    const proposals = await group();
    const [fits, clashes] = await waitFor(() => {
      const rows = rowsOf(proposals);
      expect(rows[0]).toHaveTextContent("Fits Plan A: nothing else meets Tue Thu 13:00–14:20.");
      return rows;
    });
    expect(fits).toBeDefined();
    expect(clashes).toHaveTextContent("Clashes withMATH 135 LEC 001·Fri13:30–14:20");
    expect(proposals).toHaveTextContent(
      "Plan A already has CS 341 LEC 001 and TUT 101. These are adds, not swaps, so applying both leaves Plan A with two CS 341 lectures and two tutorials.",
    );
    expect(proposals).toHaveTextContent("Applying P2 adds a second conflict to Plan A.");
  });
});

describe("ProposalCard: applying", () => {
  it("sends the remaining changes to the chosen schedule, with both buttons off while it works (PC-12)", async () => {
    const backend = scheduleBackend([planA(), backup]);
    let release: () => void = () => undefined;
    server.use(
      http.post("*/api/schedules/:id/apply-changes", async ({ request }) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        const { changes } = changesSchema.parse(await request.json());
        return HttpResponse.json({ applied: changes.map((change) => ({ action: change.action, course_id: "CS 341", success: true })), schedule: planA() });
      }),
    );
    const { user } = renderKit(card());
    const proposals = await group();
    await user.click(await applyButton(proposals, "Apply 2 changes"));
    const pending = await within(proposals).findByRole("button", { name: "Applying 2 changes…" });
    expect(pending).toBeDisabled();
    expect(within(proposals).getByRole("button", { name: "Dismiss" })).toBeDisabled();
    expect(within(proposals).getByText("Checking conflicts again")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove P1 from this proposal" })).toBeDisabled();
    act(() => release());
    expect(await group("Applied changes")).toBeInTheDocument();
    expect(backend.gets[0]?.pathname).toBe("/api/schedules");
  });

  it("still says Applying… after the student leaves and comes back while it runs, and never sends twice", async () => {
    let release: () => void = () => undefined;
    let requests = 0;
    server.use(
      http.get("*/api/schedules", () => HttpResponse.json([planA()])),
      http.post("*/api/schedules/:id/apply-changes", async ({ request }) => {
        requests += 1;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        const { changes } = changesSchema.parse(await request.json());
        return HttpResponse.json({ applied: changes.map((change) => ({ action: change.action, course_id: "CS 341", success: true })), schedule: planA() });
      }),
    );
    const first = renderKit(card({ proposals: [proposal()] }));
    await first.user.click(await applyButton(await group(), "Apply P1"));
    await screen.findByRole("button", { name: "Applying P1…" });
    first.unmount();

    const again = renderKit(card({ proposals: [proposal()] }));
    const pending = await screen.findByRole("button", { name: "Applying P1…" });
    expect(pending).toBeDisabled();
    await again.user.click(pending);
    act(() => release());
    expect(await group("Applied changes")).toHaveTextContent("Applied to Plan A · 1 change");
    expect(requests).toBe(1);
  });

  it("says an apply failed when it failed while the student was away, once they are back (PC-14)", async () => {
    let release: () => void = () => undefined;
    server.use(
      http.get("*/api/schedules", () => HttpResponse.json([planA()])),
      http.post("*/api/schedules/:id/apply-changes", async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.text("Internal Server Error", { status: 500 });
      }),
    );
    const first = renderKit(card({ proposals: [proposal()] }));
    await first.user.click(await applyButton(await group(), "Apply P1"));
    await screen.findByRole("button", { name: "Applying P1…" });
    first.unmount();
    act(() => release());
    await new Promise((resolve) => setTimeout(resolve, 20));

    renderKit(card({ proposals: [proposal()] }));
    const proposals = await group();
    expect(await within(proposals).findByRole("alert")).toHaveTextContent("P1 wasn’t applied. The server had a problem. Plan A is unchanged.");
    expect(within(proposals).getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("applies everything: the applied record, a toast with the count, and the schedule updated in the cache (PC-13, PC-15)", async () => {
    const backend = scheduleBackend([planA(), backup]);
    const after = planA([scheduleEntry({ section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" })]);
    backend.answer({ schedule: after });
    const onOpenSchedule = vi.fn();
    const { user, queryClient } = renderKit(card({ onOpenSchedule }));
    await user.click(await applyButton(await group(), "Apply 2 changes"));
    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("Applied to Plan A · 2 changes");
    expect(rowsOf(applied).map((row) => row.textContent)).toEqual([
      expect.stringContaining("SwappedCS 341 LEC 001 → LEC 003"),
      expect.stringContaining("AddedCS 341 TUT 102"),
    ]);
    expect(applied).toHaveTextContent("Plan A has no new conflicts.");
    // The toast names the schedule in its sentence; its action stays short, whatever the name (rehearsal rerun, 2026-12-01).
    const toast = (await screen.findByText("Applied 2 changes to Plan A")).closest("[data-sonner-toast]");
    if (!(toast instanceof HTMLElement)) throw new Error("No toast was drawn.");
    fireEvent.click(within(toast).getByRole("button", { name: "Open schedule" }));
    expect(onOpenSchedule).toHaveBeenCalledWith(412);
    onOpenSchedule.mockClear();
    const cached = queryClient.getQueryData<Schedule[]>(queryKeys.scheduleList("1271"));
    expect(cached?.find((schedule) => schedule.id === 412)?.entries.map((entry) => entry.section.classNumber)).toEqual([5891]);
    await user.click(within(applied).getByRole("button", { name: "Open Plan A" }));
    expect(onOpenSchedule).toHaveBeenCalledWith(412);
  });

  it("judges each change on its own: some applied, the rest refused with why, and no success toast (PC-14, BUG-15)", async () => {
    const backend = scheduleBackend([planA()]);
    backend.answer({
      verdicts: (index) => (index === 0 ? { success: true } : { success: false, error: "This section isn’t offered in this schedule’s term." }),
    });
    const onAskAgain = vi.fn();
    const { user } = renderKit(
      card({
        onAskAgain,
        proposals: [swapProposal(), swapProposal({ section_id: 5998, section_code: "TUT 102", old_section_id: 5997, old_section_code: "TUT 101" })],
      }),
    );
    await user.click(await applyButton(await group(), "Apply 2 changes"));
    const result = await group("Applied changes");
    expect(result).toHaveTextContent("1 of 2 applied · to Plan A just now");
    const [done, refused] = rowsOf(result);
    expect(done).toHaveTextContent("Swapped");
    expect(refused).toHaveTextContent("Not applied");
    expect(refused).toHaveTextContent("The server refused it when it checked Plan A again.");
    expect(refused).toHaveTextContent("TUT 101 is still in Plan A, so you still have a tutorial.");
    await user.click(within(refused ?? result).getByRole("button", { name: "Ask for another tutorial" }));
    expect(onAskAgain).toHaveBeenCalledWith("Can you find another CS 341 tutorial that fits Plan A?");
    expect(screen.queryByText(/^Applied \d/)).toBeNull();
  });

  it("keeps the card when the server refuses every change: one error, why under each row, and Apply again (PC-14, map 7.3)", async () => {
    const backend = scheduleBackend([planA(), backup]);
    backend.answer({ verdicts: () => ({ success: false, error: "400: {'error': 'term_mismatch', 'message': 'Proposed section…'}" }) });
    const onAskAgain = vi.fn();
    const { user } = renderKit(card({ proposals: [proposal()], onAskAgain }));
    const proposals = await group();
    await user.click(await applyButton(proposals, "Apply P1"));
    expect(await within(proposals).findByRole("alert")).toHaveTextContent("No changes were applied. Plan A is unchanged.");
    const [row] = rowsOf(proposals);
    expect(row).toHaveTextContent("found no class 5891 in Winter 2027 (term_mismatch)");
    expect(row).toHaveTextContent("Nothing was added to Plan A.");
    await user.click(within(row ?? proposals).getByRole("button", { name: "Ask for another lecture" }));
    expect(onAskAgain).toHaveBeenCalledWith("Can you find another CS 341 lecture that fits Plan A?");
    expect(screen.queryByRole("group", { name: "Applied changes" })).toBeNull();
    expect(screen.queryByText(/Applied/)).toBeNull();
    expect(messageOverlayStore.getState().entries[KEY]?.card.applied).toBeNull();

    // Another schedule may take it: picking one clears the reasons, which were about Plan A.
    backend.answer({});
    await user.click(within(proposals).getByRole("combobox", { name: "Schedule to change, Winter 2027" }));
    await user.click(await screen.findByRole("option", { name: "Backup (mostly online)" }));
    expect(within(proposals).queryByRole("alert")).toBeNull();
    expect(proposals).not.toHaveTextContent("term_mismatch");
    await user.click(await applyButton(proposals, "Apply P1"));
    expect(await group("Applied changes")).toHaveTextContent("Applied to Backup (mostly online) · 1 change");
    expect(backend.applied.map((request) => request.scheduleId)).toEqual([412, 418]);
  });

  it("keeps the card and says so when the request fails as a whole, with Try again only where it can help (PC-14)", async () => {
    const backend = scheduleBackend([planA()]);
    backend.answer({ failWith: HttpResponse.text("Internal Server Error", { status: 500 }) });
    const { user } = renderKit(card({ proposals: [proposal()] }));
    const proposals = await group();
    await user.click(await applyButton(proposals, "Apply P1"));
    expect(await within(proposals).findByRole("alert")).toHaveTextContent("P1 wasn’t applied. The server had a problem. Plan A is unchanged.");
    expect(within(proposals).queryByText(/Applied/)).toBeNull();
    backend.answer({
      failWith: HttpResponse.json(
        { detail: { error: "term_mismatch", message: "Proposed section doesn’t belong to this schedule’s term (1271)." } },
        { status: 400 },
      ),
    });
    await user.click(within(proposals).getByRole("button", { name: "Try again" }));
    expect(await within(proposals).findByText(/Proposed section doesn’t belong to this schedule’s term/)).toBeInTheDocument();
    expect(within(proposals).queryByRole("button", { name: "Try again" })).toBeNull();
    expect(within(proposals).getByRole("button", { name: "Apply P1" })).toBeEnabled();
  });

  it("says the changes were sent, never that the plan is unchanged, when neither the answer nor the schedule can be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onOpenSchedule = vi.fn();
    const backend = scheduleBackend([planA()]);
    // The same backend change in the apply answer's schedule and in the schedule read again.
    const drifted = { ...planA(), total_credits: "unknown" };
    backend.answer({ failWith: HttpResponse.json({ applied: [{ action: "add", course_id: "CS 341", success: true, error: null, code: null }], schedule: drifted }) });
    server.use(http.get("*/api/schedules/412", () => HttpResponse.json(drifted)));
    const { user } = renderKit(card({ proposals: [proposal()], onOpenSchedule }));
    const proposals = await group();
    await user.click(await applyButton(proposals, "Apply P1"));

    const sentence = await within(proposals).findByText("Sent the change to Plan A, but couldn’t read what came of it. Open Plan A to see what changed.");
    // A status, not an alert: the changes went, only what came of them is unknown.
    expect(sentence.closest("p")).toHaveAttribute("role", "status");
    expect(within(proposals).queryByRole("alert")).toBeNull();
    expect(proposals).not.toHaveTextContent(/unchanged|wasn’t applied/);
    await user.click(within(proposals).getByRole("button", { name: "Open Plan A" }));
    expect(onOpenSchedule).toHaveBeenCalledWith(412);
  });

  describe("when the answer cannot be read but the schedule can (frontend review 2)", () => {
    const lectureThree = scheduleEntry({ schedule_course_id: 2, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" });
    /** Plan A as the apply leaves it on the server, read again because the answer cannot be. */
    function readsAfterwards(after: RawSchedule) {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      server.use(http.get("*/api/schedules/412", () => HttpResponse.json(after)));
    }
    const unreadable = () => HttpResponse.json({ applied: "drifted" });

    it("reads an add of a section the plan already had as refused, never applied, and offers no Undo that would take it away", async () => {
      const already = planA([scheduleEntry({ section_id: 5607, section_code: "LEC 001" }), lectureThree]);
      scheduleBackend([already]).answer({ failWith: unreadable() });
      readsAfterwards(already);
      const { user } = renderKit(card({ proposals: [proposal({ section_code: "LEC 003" })] }));
      const proposals = await group();
      await user.click(await applyButton(proposals, "Apply P1"));

      expect(await within(proposals).findByRole("alert")).toHaveTextContent("No changes were applied. Plan A is unchanged.");
      expect(proposals).toHaveTextContent("The server refused it: CS 341 LEC 003 is already in Plan A.");
      expect(screen.queryByRole("group", { name: "Applied changes" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    });

    it("applies a change the schedule shows it made, with Undo, when nothing else changed", async () => {
      scheduleBackend([planA()]).answer({ failWith: unreadable() });
      readsAfterwards(planA([scheduleEntry({ section_id: 5607, section_code: "LEC 001" }), lectureThree]));
      const { user } = renderKit(card({ proposals: [proposal({ section_code: "LEC 003" })] }));
      await user.click(await applyButton(await group(), "Apply P1"));

      const applied = await group("Applied changes");
      expect(applied).toHaveTextContent("Applied to Plan A · 1 change");
      expect(within(applied).getByRole("button", { name: "Undo P1" })).toBeEnabled();
    });

    it("applies a change the schedule shows, but offers no Undo when something else on it changed too", async () => {
      scheduleBackend([planA()]).answer({ failWith: unreadable() });
      readsAfterwards(planA([scheduleEntry({ section_id: 5607, section_code: "LEC 001" }), lectureThree, mathLecture]));
      const { user } = renderKit(card({ proposals: [proposal({ section_code: "LEC 003" })] }));
      await user.click(await applyButton(await group(), "Apply P1"));

      const applied = await group("Applied changes");
      expect(applied).toHaveTextContent("Applied to Plan A · 1 change");
      expect(within(applied).queryByRole("button", { name: /^Undo/ })).toBeNull();
    });

    it("says the change was sent, never that the plan is unchanged, when none shows but something else changed", async () => {
      scheduleBackend([planA()]).answer({ failWith: unreadable() });
      readsAfterwards(planA([scheduleEntry({ section_id: 5607, section_code: "LEC 001" }), mathLecture]));
      const { user } = renderKit(card({ proposals: [proposal({ section_code: "LEC 003" })] }));
      const proposals = await group();
      await user.click(await applyButton(proposals, "Apply P1"));

      expect(await within(proposals).findByText("Sent the change to Plan A, but couldn’t read what came of it. Open Plan A to see what changed.")).toBeInTheDocument();
      expect(proposals).not.toHaveTextContent(/unchanged/);
    });
  });

  it("says the schedule no longer exists when it was deleted meanwhile, and moves to another of the term’s (PC-14)", async () => {
    const backend = scheduleBackend([planA(), backup]);
    backend.answer({ failWith: HttpResponse.json({ detail: "Schedule not found" }, { status: 404 }) });
    const { user } = renderKit(card({ proposals: [proposal()] }));
    const proposals = await group();
    const apply = await applyButton(proposals, "Apply P1");
    backend.setLists([backup]);
    await user.click(apply);
    expect(await within(proposals).findByRole("alert")).toHaveTextContent("P1 wasn’t applied: Plan A no longer exists.");
    expect(await within(proposals).findByText("Backup (mostly online)")).toBeInTheDocument();
    expect(within(proposals).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("names an overlap an applied section brought (m.5 apply-conflict)", async () => {
    const backend = scheduleBackend([planA([mathLecture])]);
    const tutorial = proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" });
    backend.answer({
      schedule: planA([
        mathLecture,
        scheduleEntry({ schedule_course_id: 9, section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30:00", end_time: "14:20:00" }),
      ]),
    });
    const { user } = renderKit(card({ proposals: [tutorial], onOpenSchedule: vi.fn() }));
    await user.click(await applyButton(await group(), "Apply P1"));
    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("1 new conflict");
    expect(applied).toHaveTextContent("01OverlapsMATH 135 LEC 001·Fri13:30–14:20");
    expect(applied).toHaveTextContent("Plan A now has a new conflict.");
    expect(within(applied).getByRole("button", { name: "Fix it in Plan A" })).toBeInTheDocument();
  });

  it("numbers a new conflict as the Schedule page does, after the plan’s own earlier one (m.5 apply-conflict: 02)", async () => {
    const monday = (id: number, sectionId: number, courseId: string, start: string, end: string) =>
      scheduleEntry({ schedule_course_id: id, section_id: sectionId, course_id: courseId, day_pattern: "M", start_time: start, end_time: end });
    const own = [mathLecture, monday(3, 3104, "ECON 101", "10:00:00", "11:20:00"), monday(4, 4904, "BET 210", "10:30:00", "11:50:00")];
    const backend = scheduleBackend([planA(own)]);
    const tutorial = proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" });
    backend.answer({
      schedule: planA([...own, scheduleEntry({ schedule_course_id: 9, section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30:00", end_time: "14:20:00" })]),
    });
    const { user } = renderKit(card({ proposals: [tutorial], onOpenSchedule: vi.fn() }));
    await user.click(await applyButton(await group(), "Apply P1"));
    const applied = await group("Applied changes");
    // Monday's ECON 101 and BET 210 are 01; the Friday clash the tutorial brought is 02.
    expect(rowsOf(applied)[0]).toHaveTextContent("02OverlapsMATH 135 LEC 001·Fri13:30–14:20");
  });

  it("undoes only the change that brought a new conflict, and keeps the rest applied (m.5 apply-conflict)", async () => {
    const backend = scheduleBackend([planA([mathLecture])]);
    const lecture = proposal();
    const tutorial = proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" });
    const added = (id: number, code: string, days: string, start: string, end: string) =>
      scheduleEntry({ schedule_course_id: id, section_id: id === 8 ? 5891 : 5999, section_code: code, day_pattern: days, start_time: start, end_time: end });
    backend.answer({ schedule: planA([mathLecture, added(8, "LEC 003", "TTh", "13:00:00", "14:20:00"), added(9, "TUT 103", "F", "13:30:00", "14:20:00")]) });
    const { user } = renderKit(card({ proposals: [lecture, tutorial], onOpenSchedule: vi.fn() }));
    await user.click(await applyButton(await group(), "Apply 2 changes"));
    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("1 new conflict");

    backend.answer({ schedule: planA([mathLecture, added(8, "LEC 003", "TTh", "13:00:00", "14:20:00")]) });
    await user.click(within(applied).getByRole("button", { name: "Undo P2" }));
    await waitFor(() => expect(applied).toHaveTextContent("Applied to Plan A · 1 change"));
    expect(backend.applied[1]?.changes).toEqual([{ action: "remove", section_id: 5999, old_section_id: null }]);
    expect(rowsOf(applied).map((row) => row.textContent)).toEqual([expect.stringContaining("AddedCS 341 LEC 003")]);
    expect(applied).not.toHaveTextContent(/\d new conflict/);
    expect(applied).toHaveTextContent("Plan A has no new conflicts.");
    expect(within(applied).getByRole("button", { name: "Undo P1" })).toBeInTheDocument();
    expect(messageOverlayStore.getState().entries[KEY]?.card.removed).toEqual([1]);
  });

  it("counts two applied changes that clash with each other as one conflict, before and after the apply, and undoes the later one", async () => {
    const backend = scheduleBackend([planA([])]);
    const systems = { section_id: 6001, course_id: "CS 350", section_code: "LEC 001", start_time: "13:30", end_time: "14:50" };
    const lectureEntry = scheduleEntry({ schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" });
    const systemsEntry = scheduleEntry({ ...systems, schedule_course_id: 9, start_time: "13:30:00", end_time: "14:50:00" });
    backend.answer({ schedule: planA([lectureEntry, systemsEntry]) });
    const { user } = renderKit(card({ proposals: [proposal(), proposal(systems)] }));

    // Before: Plan A is empty, but Apply sends both, so neither says nothing else meets it.
    const proposals = await group();
    const apply = await applyButton(proposals, "Apply 2 changes");
    const [first, second] = rowsOf(proposals);
    expect(first).toHaveTextContent("Clashes with P2,CS 350 LEC 001");
    expect(second).toHaveTextContent("Clashes with P1,CS 341 LEC 003");
    expect(proposals).not.toHaveTextContent("nothing else meets");
    expect(proposals).toHaveTextContent("Applying P1 and P2 adds a conflict to Plan A.");

    // After: each row names the other, and the card counts the pair once, as the Schedule page does.
    await user.click(apply);
    const applied = await group("Applied changes");
    expect(within(applied).getByText("1 new conflict")).toBeInTheDocument();
    const [done1, done2] = rowsOf(applied);
    expect(done1).toHaveTextContent("OverlapsCS 350 LEC 001");
    expect(done2).toHaveTextContent("OverlapsCS 341 LEC 003");
    expect(applied).toHaveTextContent("Plan A now has a new conflict.");
    expect(applied).not.toHaveTextContent("2 new conflicts");

    // Taking back P2 clears the conflict, and P1's note about it goes with it.
    backend.answer({ schedule: planA([lectureEntry]) });
    await user.click(within(applied).getByRole("button", { name: "Undo P2" }));
    await waitFor(() => expect(applied).toHaveTextContent("Applied to Plan A · 1 change"));
    expect(backend.applied[1]?.changes).toEqual([{ action: "remove", section_id: 6001, old_section_id: null }]);
    expect(applied).not.toHaveTextContent("Overlaps");
    expect(applied).not.toHaveTextContent(/new conflict\b/);
    expect(applied).toHaveTextContent("Plan A has no new conflicts.");
    expect(within(applied).getByRole("button", { name: "Undo P1" })).toBeInTheDocument();
  });

  it("keeps the P-numbers through an apply after a row above is removed: the done row, its overlap and Undo are P2's (PC-09, BUG-66)", async () => {
    const backend = scheduleBackend([planA([scheduleEntry({ section_id: 5607, section_code: "LEC 001" }), mathLecture])]);
    const tutorial = proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" });
    backend.answer({
      schedule: planA([
        scheduleEntry({ section_id: 5607, section_code: "LEC 001" }),
        mathLecture,
        scheduleEntry({ schedule_course_id: 9, section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30:00", end_time: "14:20:00" }),
      ]),
    });
    const { user } = renderKit(card({ proposals: [swapProposal(), tutorial] }));
    await group();
    await user.click(screen.getByRole("button", { name: "Remove P1 from this proposal" }));
    await user.click(await applyButton(group(), "Apply P2"));

    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("Applied to Plan A · 1 change");
    const [done, ...others] = rowsOf(applied);
    expect(others).toEqual([]);
    expect(done).toHaveTextContent("P2");
    expect(done).toHaveTextContent("AddedCS 341 TUT 103");
    expect(done).toHaveTextContent("OverlapsMATH 135 LEC 001·Fri13:30–14:20");
    await user.click(within(applied).getByRole("button", { name: "Undo P2" }));
    expect(await group("Proposed changes")).toHaveTextContent("Proposed changes (1)");
    expect(backend.applied[1]?.changes).toEqual([{ action: "remove", section_id: 5999, old_section_id: null }]);
  });

  it("puts each refusal under its own P-number when a row above was removed (PC-09, PC-14)", async () => {
    const backend = scheduleBackend([planA([mathLecture])]);
    const mismatch: Verdict = { success: false, error: "400: {'error': 'term_mismatch', 'message': 'Proposed section…'}" };
    const refused: Verdict = { success: false, error: "Could not save the change." };
    backend.answer({ verdicts: (index) => (index === 0 ? mismatch : refused) });
    const { user } = renderKit(
      card({
        proposals: [
          swapProposal(),
          proposal(),
          proposal({ section_id: 5998, section_code: "TUT 102", day_pattern: "F", start_time: "11:30", end_time: "12:20" }),
        ],
      }),
    );
    const proposals = await group();
    await user.click(screen.getByRole("button", { name: "Remove P1 from this proposal" }));
    await user.click(await applyButton(proposals, "Apply 2 changes"));

    // Every change refused: the card stays, and each reason sits under the row it is about.
    expect(await within(proposals).findByRole("alert")).toHaveTextContent("No changes were applied. Plan A is unchanged.");
    const [second, third] = rowsOf(proposals);
    expect(second).toHaveTextContent("P2");
    expect(second).toHaveTextContent("found no class 5891 in Winter 2027 (term_mismatch)");
    expect(third).toHaveTextContent("P3");
    expect(third).toHaveTextContent("The server refused it when it checked Plan A again.");
    expect(third).not.toHaveTextContent("term_mismatch");

    // Then P2 goes through and P3 is refused.
    backend.answer({
      verdicts: (index) => (index === 0 ? { success: true } : mismatch),
      schedule: planA([
        mathLecture,
        scheduleEntry({ schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" }),
      ]),
    });
    await user.click(await applyButton(proposals, "Apply 2 changes"));
    const result = await group("Applied changes");
    expect(result).toHaveTextContent("1 of 2 applied · to Plan A just now");
    const [done, notApplied] = rowsOf(result);
    expect(done).toHaveTextContent("P2");
    expect(done).toHaveTextContent("AddedCS 341 LEC 003");
    expect(notApplied).toHaveTextContent("P3");
    expect(notApplied).toHaveTextContent("Not applied");
    expect(notApplied).toHaveTextContent("found no class 5998 in Winter 2027 (term_mismatch)");
    expect(within(notApplied ?? result).getByRole("button", { name: "Remove P3" })).toBeInTheDocument();
    expect(within(result).getByRole("button", { name: "Undo P2" })).toBeInTheDocument();
  });

  it("never counts a removal as bringing a conflict, and Undo takes back every applied change", async () => {
    const lecture479 = { section_id: 8503, course_id: "CS 479", section_code: "LEC 003", day_pattern: "MW", start_time: "16:00:00", end_time: "17:20:00" };
    const mathTutorial = scheduleEntry({
      schedule_course_id: 2,
      section_id: 5650,
      course_id: "MATH 135",
      section_code: "TUT 101",
      day_pattern: "M",
      start_time: "16:30:00",
      end_time: "17:20:00",
    });
    const backend = scheduleBackend([planA([scheduleEntry(lecture479), mathTutorial])]);
    // The design's fix for conflict 01, with an unrelated add beside it.
    const removal = proposal({ ...lecture479, action: "remove", start_time: "16:00", end_time: "17:20" });
    backend.answer({
      schedule: planA([
        mathTutorial,
        scheduleEntry({ schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" }),
      ]),
    });
    const { user } = renderKit(card({ proposals: [removal, proposal()] }));
    await user.click(await applyButton(await group(), "Apply 2 changes"));

    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("Applied to Plan A · 2 changes");
    expect(applied).not.toHaveTextContent(/\d new conflict/);
    expect(applied).not.toHaveTextContent("Overlaps");
    expect(applied).toHaveTextContent("Plan A has no new conflicts.");
    await user.click(within(applied).getByRole("button", { name: "Undo 2 changes" }));
    expect(await group("Proposed changes")).toHaveTextContent("Proposed changes (2)");
    expect(backend.applied[1]?.changes).toEqual([
      { action: "remove", section_id: 5891, old_section_id: null },
      { action: "add", section_id: 8503, old_section_id: null },
    ]);
  });

  it("undoes an apply with the sections the student had, and offers the changes again", async () => {
    const backend = scheduleBackend([planA()]);
    const { user } = renderKit(card({ proposals: [swapProposal()] }));
    await user.click(await applyButton(await group(), "Apply P1"));
    const applied = await group("Applied changes");
    await user.click(within(applied).getByRole("button", { name: "Undo P1" }));
    expect(await group("Proposed changes")).toBeInTheDocument();
    expect(backend.applied[1]?.changes).toEqual([{ action: "swap", section_id: 5607, old_section_id: 5891 }]);
    expect(messageOverlayStore.getState().entries[KEY]?.card.applied).toBeNull();
  });

  it("keeps keyboard focus in the card when Remove, Apply or Undo takes its own button away (G-21)", async () => {
    scheduleBackend([planA()]);
    const { user } = renderKit(card());
    const proposals = await group();
    within(proposals).getByRole("button", { name: "Remove P1 from this proposal" }).focus();
    await user.keyboard("{Enter}");
    expect(proposals).toHaveTextContent("Proposed changes (1)");
    expect(proposals).toHaveFocus();

    (await applyButton(proposals, "Apply P2")).focus();
    await user.keyboard("{Enter}");
    const applied = await group("Applied changes");
    expect(applied).toHaveFocus();

    within(applied).getByRole("button", { name: "Undo P2" }).focus();
    await user.keyboard("{Enter}");
    expect(await group("Proposed changes")).toHaveFocus();
  });

  it("leaves focus alone when the student applied with the pointer from elsewhere", async () => {
    scheduleBackend([planA()]);
    const { user } = renderKit(
      <>
        <input aria-label="Message" />
        {card({ proposals: [swapProposal()] })}
      </>,
    );
    const box = screen.getByRole("textbox", { name: "Message" });
    const apply = await applyButton(group(), "Apply P1");
    box.focus();
    apply.click();
    await group("Applied changes");
    await user.keyboard("x");
    expect(box).toHaveValue("x");
  });

  it("keeps an applied result across a reload, without an undo it could no longer do exactly", async () => {
    scheduleBackend([planA()]);
    const { user, unmount } = renderKit(card({ proposals: [swapProposal()] }));
    await user.click(await applyButton(await group(), "Apply P1"));
    await group("Applied changes");
    unmount();
    renderKit(card({ proposals: [swapProposal()] }));
    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("Applied to Plan A · 1 change");
    expect(within(applied).queryByRole("button", { name: /Undo/ })).toBeNull();
  });
});

describe("ProposalCard: Try P2 again (m.5)", () => {
  const lecture = scheduleEntry({ section_id: 5607, section_code: "LEC 001" });
  const oldTutorial = scheduleEntry({ schedule_course_id: 2, section_id: 5997, section_code: "TUT 101", day_pattern: "F", start_time: "10:30:00", end_time: "11:20:00" });
  const newLecture = scheduleEntry({ schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" });
  const newTutorial = scheduleEntry({ schedule_course_id: 9, section_id: 5998, section_code: "TUT 102", day_pattern: "F", start_time: "11:30:00", end_time: "12:20:00" });
  const swaps = [swapProposal(), swapProposal({ section_id: 5998, section_code: "TUT 102", day_pattern: "F", start_time: "11:30", end_time: "12:20", old_section_id: 5997, old_section_code: "TUT 101" })];
  const notSaved: Verdict = { success: false, error: "This change could not be saved. Please try again.", code: "not_saved" };

  /** A held answer: the test releases it once it has seen the card working. */
  function held(): { promise: Promise<void>; release: () => void } {
    let release: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  /** Applies both swaps; the server takes P1 and could not save P2. Returns the applied card and its refused row. */
  async function partlyApplied(onAskAgain = vi.fn()) {
    const backend = scheduleBackend([planA([lecture, oldTutorial])]);
    backend.answer({ verdicts: (index) => (index === 0 ? { success: true } : notSaved), schedule: planA([newLecture, oldTutorial]) });
    const rendered = renderKit(card({ proposals: swaps, onAskAgain }));
    await rendered.user.click(await applyButton(await group(), "Apply 2 changes"));
    const applied = await group("Applied changes");
    expect(applied).toHaveTextContent("1 of 2 applied · to Plan A just now");
    /** P2's row, read again each time: the card redraws it as its state changes. */
    const refused = () => {
      const row = rowsOf(applied)[1];
      if (row === undefined) throw new Error("The card has no second row.");
      return row;
    };
    return { ...rendered, backend, applied, refused };
  }

  it("offers Try P2 again in place of asking for another, sends only P2 to the same schedule as it now stands, and shows it applied", async () => {
    const onAskAgain = vi.fn();
    const { user, backend, applied, refused } = await partlyApplied(onAskAgain);
    expect(refused()).toHaveTextContent("Not applied");
    expect(refused()).toHaveTextContent("The server couldn’t save it this time, so it wrote nothing. A second try usually goes through.");
    expect(refused()).toHaveTextContent("TUT 101 is still in Plan A, so you still have a tutorial.");
    expect(within(refused()).queryByRole("button", { name: "Ask for another tutorial" })).toBeNull();

    const answer = held();
    backend.answer({ schedule: planA([newLecture, newTutorial]), hold: answer.promise });
    await user.click(within(refused()).getByRole("button", { name: "Try P2 again" }));
    // Applying: the row's own button says so, and nothing else on the card can start meanwhile.
    expect(within(refused()).getByRole("button", { name: "Applying P2…" })).toBeDisabled();
    expect(within(applied).getByRole("button", { name: "Undo P1" })).toBeDisabled();
    expect(within(refused()).getByRole("button", { name: "Remove P2" })).toBeDisabled();
    // The button that had focus is busy, so focus waits on the card rather than the page body (G-21).
    expect(applied).toHaveFocus();
    act(() => answer.release());

    await waitFor(() => expect(applied).toHaveTextContent("Applied to Plan A · 2 changes"));
    expect(rowsOf(applied).map((row) => row.textContent)).toEqual([
      expect.stringContaining("SwappedCS 341 LEC 001 → LEC 003"),
      expect.stringContaining("SwappedCS 341 TUT 101 → TUT 102"),
    ]);
    expect(applied).toHaveTextContent("Plan A has no new conflicts.");
    expect(backend.applied.map((request) => request.scheduleId)).toEqual([412, 412]);
    expect(backend.applied[1]?.changes).toEqual([{ action: "swap", section_id: 5998, old_section_id: 5997 }]);
    expect(messageOverlayStore.getState().entries[KEY]?.card.applied?.outcomes.map((outcome) => outcome.outcome)).toEqual(["applied", "applied"]);
    // Undo now takes back both changes, with the sections the student had before the first apply.
    expect(within(applied).getByRole("button", { name: "Undo 2 changes" })).toBeEnabled();
    expect(onAskAgain).not.toHaveBeenCalled();
  });

  it("keeps the row refused with the new reason when the second try is refused too, and asks for another once a try cannot help", async () => {
    const onAskAgain = vi.fn();
    const { user, backend, applied, refused } = await partlyApplied(onAskAgain);
    backend.answer({ verdicts: () => notSaved, schedule: planA([newLecture, oldTutorial]) });
    await user.click(within(refused()).getByRole("button", { name: "Try P2 again" }));
    await waitFor(() => expect(within(refused()).getByRole("button", { name: "Try P2 again" })).toBeEnabled());
    expect(applied).toHaveTextContent("1 of 2 applied");
    expect(refused()).toHaveTextContent("A second try usually goes through.");

    backend.answer({ verdicts: () => ({ success: false, error: "Not offered in this term.", code: "term_mismatch" }), schedule: planA([newLecture, oldTutorial]) });
    await user.click(within(refused()).getByRole("button", { name: "Try P2 again" }));
    await waitFor(() => expect(refused()).toHaveTextContent("found no class 5998 in Winter 2027 (term_mismatch)"));
    expect(within(refused()).queryByRole("button", { name: /^Try P2 again/ })).toBeNull();
    await user.click(within(refused()).getByRole("button", { name: "Ask for another tutorial" }));
    expect(onAskAgain).toHaveBeenCalledWith("Can you find another CS 341 tutorial that fits Plan A?");
    expect(applied).toHaveTextContent("1 of 2 applied");
  });

  it.each([
    ["the server had a problem", HttpResponse.text("Internal Server Error", { status: 500 }), "P2 still isn’t applied. The server had a problem. Plan A is as it was."],
    ["the connection dropped", HttpResponse.error(), "P2 still isn’t applied. The connection dropped. Plan A is as it was."],
  ])("says under the row when the second try failed as a whole (%s), and offers it again", async (_name, failure, sentence) => {
    const { user, backend, applied, refused } = await partlyApplied();
    backend.answer({ failWith: failure });
    await user.click(within(refused()).getByRole("button", { name: "Try P2 again" }));
    expect(await within(refused()).findByRole("alert")).toHaveTextContent(sentence);
    expect(within(refused()).getByRole("button", { name: "Try P2 again" })).toBeEnabled();
    expect(applied).toHaveTextContent("1 of 2 applied");

    backend.answer({ schedule: planA([newLecture, newTutorial]) });
    await user.click(within(refused()).getByRole("button", { name: "Try P2 again" }));
    await waitFor(() => expect(applied).toHaveTextContent("Applied to Plan A · 2 changes"));
    expect(within(applied).queryByRole("alert")).toBeNull();
  });

  it("offers no further try when the schedule was deleted meanwhile", async () => {
    const onAskAgain = vi.fn();
    const { user, backend, refused } = await partlyApplied(onAskAgain);
    backend.answer({ failWith: HttpResponse.json({ detail: "Schedule not found" }, { status: 404 }) });
    await user.click(within(refused()).getByRole("button", { name: "Try P2 again" }));
    expect(await within(refused()).findByRole("alert")).toHaveTextContent("P2 still isn’t applied: Plan A no longer exists.");
    expect(within(refused()).queryByRole("button", { name: /^Try P2 again/ })).toBeNull();
    expect(within(refused()).getByRole("button", { name: "Ask for another tutorial" })).toBeEnabled();
  });

  it("sends Try P2 again once, however fast it is pressed twice", async () => {
    const { user, backend, refused } = await partlyApplied();
    const answer = held();
    backend.answer({ schedule: planA([newLecture, newTutorial]), hold: answer.promise });
    const retry = within(refused()).getByRole("button", { name: "Try P2 again" });
    await user.click(retry);
    await user.click(retry);
    act(() => answer.release());
    await waitFor(() => expect(backend.applied).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(backend.applied).toHaveLength(2);
  });
});

describe("ProposalCard: an undo that fails", () => {
  /** Applies two changes that bring no conflict, so Undo takes back both. */
  async function appliedTwo() {
    const backend = scheduleBackend([planA()]);
    const rendered = renderKit(card());
    await rendered.user.click(await applyButton(group(), "Apply 2 changes"));
    const applied = await group("Applied changes");
    return { ...rendered, backend, applied, undo: () => within(applied).getByRole("button", { name: "Undo 2 changes" }) };
  }

  it("withdraws Undo when the server refuses the reverse changes, since the schedule may not be as it was", async () => {
    const { user, backend, applied, undo } = await appliedTwo();
    backend.answer({ verdicts: () => ({ success: false, error: "Could not save the change." }) });
    await user.click(undo());
    expect(await within(applied).findByRole("alert")).toHaveTextContent("Undo didn’t go through: the server refused it. Plan A still has the changes.");
    expect(within(applied).queryByRole("button", { name: /Undo/ })).toBeNull();
    expect(applied).toHaveTextContent("Applied to Plan A · 2 changes");
    expect(backend.applied).toHaveLength(2);
  });

  it("withdraws Undo when only part of it went through, so it never re-sends against a half-undone schedule", async () => {
    const { user, backend, applied, undo } = await appliedTwo();
    backend.answer({ verdicts: (index) => (index === 0 ? { success: true } : { success: false, error: "Could not save the change." }) });
    await user.click(undo());
    expect(await within(applied).findByRole("alert")).toHaveTextContent("Undo only partly went through. Open Plan A to see where it stands.");
    expect(within(applied).queryByRole("button", { name: /Undo/ })).toBeNull();
  });

  it("withdraws Undo when the schedule was deleted meanwhile", async () => {
    const { user, backend, applied, undo } = await appliedTwo();
    backend.answer({ failWith: HttpResponse.json({ detail: "Schedule not found" }, { status: 404 }) });
    await user.click(undo());
    expect(await within(applied).findByRole("alert")).toHaveTextContent("Undo didn’t go through: Plan A no longer exists.");
    expect(within(applied).queryByRole("button", { name: /Undo/ })).toBeNull();
  });

  it("keeps Undo after a server error, and a second press sends the same reverse changes", async () => {
    const { user, backend, applied, undo } = await appliedTwo();
    backend.answer({ failWith: HttpResponse.text("Internal Server Error", { status: 500 }) });
    await user.click(undo());
    const alert = await within(applied).findByRole("alert");
    expect(alert).toHaveTextContent(/^Undo didn’t go through\. .+ Plan A still has the changes\.$/);
    expect(undo()).toBeEnabled();

    backend.answer({});
    await user.click(undo());
    expect(await group("Proposed changes")).toHaveTextContent("Proposed changes (2)");
    expect(backend.applied).toHaveLength(3);
    expect(backend.applied[2]?.changes).toEqual(backend.applied[1]?.changes);
    expect(backend.applied[1]?.changes).toEqual([
      { action: "remove", section_id: 5998, old_section_id: null },
      { action: "swap", section_id: 5607, old_section_id: 5891 },
    ]);
  });
});

describe("ProposalCard: full sections (spec e, m.3)", () => {
  const fullSwap = () =>
    swapProposal({
      course_id: "CS 479",
      section_id: 6073,
      section_code: "LEC 001",
      day_pattern: "MW",
      start_time: "10:00",
      end_time: "11:20",
      seats_current: 68,
      seats_capacity: 68,
      old_section_id: 8503,
      old_section_code: "LEC 003",
    });
  const plan479 = () =>
    planA([
      scheduleEntry({
        section_id: 8503,
        course_id: "CS 479",
        section_code: "LEC 003",
        day_pattern: "MW",
        start_time: "16:00:00",
        end_time: "17:20:00",
        seats_current: 67,
        seats_capacity: 67,
      }),
    ]);
  const watched = (count: number, extra: Partial<RawWatchlistItem>[] = []) =>
    [...extra, ...Array.from({ length: count - extra.length }, (_, index) => ({ id: 300 + index, section_id: 7000 + index }))].map((item) =>
      buildWatchlistItem(item),
    );

  function watchBackend(initial: RawWatchlistItem[]) {
    let items = initial;
    const added: unknown[] = [];
    const gets: string[] = [];
    server.use(
      http.get("*/api/watchlist", ({ request }) => {
        gets.push(new URL(request.url).search);
        return HttpResponse.json(items);
      }),
      http.post("*/api/watchlist", async ({ request }) => {
        const body: unknown = await request.json();
        added.push(body);
        items = [buildWatchlistItem({ id: 999, section_id: 6073, course_id: "CS 479", section_code: "LEC 001", status: "full" }), ...items];
        return HttpResponse.json({ added: true });
      }),
    );
    return { added, gets };
  }

  it("says the swap’s section is full too, offers Watch with the slots left, then shows Watching", async () => {
    scheduleBackend([plan479()]);
    const watchlist = watchBackend(watched(4));
    const { user } = renderKit(card({ proposals: [fullSwap()], target: { kind: "fixed", scheduleId: 412 } }));
    const proposals = await group();
    expect(await within(proposals).findByText("1 of 5 watchlist slots left")).toBeInTheDocument();
    expect(proposals).toHaveTextContent("Full too, like LEC 003.");
    await user.click(within(proposals).getByRole("button", { name: "Watch LEC 001" }));
    expect(await within(proposals).findByRole("link", { name: "CS 479 LEC 001 is on your watchlist. Open watchlist" })).toHaveAttribute(
      "href",
      "/app/watchlist",
    );
    expect(watchlist.added).toEqual([{ section_id: 6073, course_id: "CS 479", term_code: "1271" }]);
    expect(watchlist.gets[0]).toBe("?term=1271");
  });

  it("shows a section already watched as Watching with its alert, never Watch again", async () => {
    scheduleBackend([plan479()]);
    watchBackend(watched(2, [{ id: 233, section_id: 6073, course_id: "CS 479", section_code: "LEC 001", notify_enabled: true }]));
    renderKit(card({ proposals: [fullSwap()], target: { kind: "fixed", scheduleId: 412 } }));
    const proposals = await group();
    expect(await within(proposals).findByRole("link", { name: "CS 479 LEC 001 is on your watchlist, alert on. Open watchlist" })).toHaveTextContent(
      "WatchingAlert on",
    );
    expect(within(proposals).queryByRole("button", { name: /^Watch/ })).toBeNull();
  });

  it("keeps Watch off with its reason when all five slots are used", async () => {
    scheduleBackend([plan479()]);
    watchBackend(watched(5));
    renderKit(card({ proposals: [fullSwap()], target: { kind: "fixed", scheduleId: 412 } }));
    const proposals = await group();
    const watch = await within(proposals).findByRole("button", { name: "Watch LEC 001" });
    expect(watch).toBeDisabled();
    expect(watch).toHaveAccessibleDescription("Watchlist full: 5 of 5 sections. Stop watching one to watch this.");
  });

  it("reads the watchlist only for a card that holds a full section, and says what an added full section means", async () => {
    scheduleBackend([planA()]);
    const watchlist = watchBackend(watched(1));
    const { unmount } = renderKit(card({ proposals: [proposal()] }));
    await applyButton(await group(), "Apply P1");
    expect(watchlist.gets).toEqual([]);
    unmount();
    renderKit(card({ overlayKey: "chat:9002", proposals: [proposal({ seats_current: 90, seats_capacity: 90 })] }));
    const proposals = await group();
    expect(await within(proposals).findByText("4 of 5 watchlist slots left")).toBeInTheDocument();
    expect(proposals).toHaveTextContent("Full now: you can plan it, but there is no seat to enrol in until one opens.");
  });
});

describe("ProposalCard: Schedule AI", () => {
  it("applies to the schedule the panel is about, with no picker (PC-02)", async () => {
    scheduleBackend([planA(), backup]);
    const { user } = renderKit(card({ proposals: [swapProposal()], target: { kind: "fixed", scheduleId: 412 } }));
    const proposals = await group();
    expect(await within(proposals).findByText("· to Plan A")).toBeInTheDocument();
    expect(within(proposals).queryByRole("combobox")).toBeNull();
    await user.click(within(proposals).getByRole("button", { name: "Apply P1" }));
    expect(await group("Applied changes")).toHaveTextContent("Applied · to Plan A just now");
  });

  it("says when the panel’s schedule is gone", async () => {
    scheduleBackend([backup]);
    renderKit(card({ proposals: [swapProposal()], target: { kind: "fixed", scheduleId: 412 } }));
    expect(await within(await group()).findByText("That schedule no longer exists")).toBeInTheDocument();
  });
});
