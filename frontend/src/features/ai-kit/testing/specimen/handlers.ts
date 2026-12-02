import { delay, http, HttpResponse, passthrough } from "msw";
import { z } from "zod";
import type { RawSchedule, RawScheduleSection, RawWatchlistItem } from "@/demo/contract";
import { buildSchedule, buildWatchlistItem } from "@/test/factories";
import { BACKUP, EMPTY_TERM, LOADING_TERM, PLAN_A, TERM, WATCHLIST } from "./fixtures";

declare global {
  interface Window {
    /** What the specimen's upload route received, for the browser test to read. */
    __specimenUploads?: { name: string; type: string; size: number }[];
    /** Each apply-changes request's changes, as [action, section, old section], for the browser test to read. */
    __specimenApplies?: [string, number, number | null][][];
  }
}

const changeSchema = z.object({
  action: z.string(),
  course_id: z.string(),
  section_id: z.number().int(),
  old_section_id: z.number().int().nullable(),
  section_code: z.string().nullable(),
  professor: z.string().nullable(),
  day_pattern: z.string().nullable(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  location: z.string().nullable(),
  seats_current: z.number(),
  seats_capacity: z.number(),
});
type Change = z.infer<typeof changeSchema>;

/** Class 5998 (TUT 102) is refused as not offered, so the default card shows a partial apply. */
const NOT_OFFERED = new Set([5998]);
/** Class 6000 (TUT 104) cannot be saved the first time it is sent (not_saved), and is saved after that. */
const NOT_SAVED_ONCE = [6000];

type Verdict = { success: true } | { success: false; error: string; code: string };

const refused = (code: string, error: string): Verdict => ({ success: false, error, code });

/**
 * One change checked against the schedule as the earlier changes left it, the way the live endpoint
 * does since backend 5806acd: nothing is written for a refused change, and `error` is a sentence.
 * `unsaved` holds the sections whose next save fails; a change that passes every check but fails
 * to save is refused as not_saved, as the live endpoint does when its savepoint fails.
 */
function verdictOf(change: Change, onSchedule: ReadonlySet<number>, unsaved: Set<number>): Verdict {
  switch (change.action) {
    case "remove":
      return onSchedule.has(change.section_id) ? { success: true } : refused("not_in_schedule", "Not in this schedule.");
    case "add":
    case "swap":
      if (change.action === "swap" && (change.old_section_id === null || !onSchedule.has(change.old_section_id))) {
        return refused("not_in_schedule", "The section to replace is not in this schedule.");
      }
      if (onSchedule.has(change.section_id)) return refused("already_in_schedule", "Already in this schedule.");
      if (NOT_OFFERED.has(change.section_id)) return refused("term_mismatch", "This section isn’t offered in this schedule’s term.");
      if (unsaved.delete(change.section_id)) return refused("not_saved", "This change could not be saved. Please try again.");
      return { success: true };
    default:
      return refused("unknown_action", "Unknown change type. Only add, remove and swap can be applied.");
  }
}

function rowOf(change: Change, id: number): RawScheduleSection {
  return {
    schedule_course_id: id,
    section_id: change.section_id,
    course_id: change.course_id,
    course_title: null,
    course_credits: null,
    section_code: change.section_code,
    professor: change.professor,
    day_pattern: change.day_pattern,
    start_time: change.start_time,
    end_time: change.end_time,
    location: change.location,
    seats_current: change.seats_current,
    seats_capacity: change.seats_capacity,
    date_start: null,
    date_end: null,
  };
}

/** Applies the changes that pass, in order, and answers once per change. */
function applyChanges(
  schedule: RawSchedule,
  changes: readonly Change[],
  unsaved: Set<number>,
): { schedule: RawSchedule; applied: (Verdict & { action: string; course_id: string })[] } {
  let courses = [...schedule.courses];
  let nextId = Math.max(0, ...courses.map((course) => course.schedule_course_id)) + 1;
  const applied = changes.map((change) => {
    const verdict = verdictOf(change, new Set(courses.map((course) => course.section_id)), unsaved);
    if (verdict.success) {
      const removed = change.action === "swap" ? change.old_section_id : change.action === "remove" ? change.section_id : null;
      courses = courses.filter((course) => course.section_id !== removed);
      if (change.action !== "remove") courses.push(rowOf(change, nextId++));
    }
    return { action: change.action, course_id: change.course_id, ...verdict };
  });
  return { schedule: { ...schedule, courses }, applied };
}

/**
 * The few backend routes the specimen calls, answered in the browser by the mock service worker:
 * schedules per term (one term never answers, one has none), creating a schedule, apply-changes,
 * the watchlist and watching a section, and uploads. Anything that is not an API path (Vite's
 * modules, fonts) goes to the network.
 */
export function specimenHandlers() {
  const lists = new Map<string, RawSchedule[]>([
    [TERM.code, [PLAN_A, BACKUP]],
    [EMPTY_TERM.code, []],
  ]);
  let watchlist: RawWatchlistItem[] = [...WATCHLIST];
  const unsaved = new Set(NOT_SAVED_ONCE);
  const replace = (next: RawSchedule) => {
    for (const [term, list] of lists) lists.set(term, list.map((schedule) => (schedule.id === next.id ? next : schedule)));
  };
  return [
    http.all(({ request }) => !new URL(request.url).pathname.startsWith("/api/"), () => passthrough()),
    http.get("*/api/schedules", async ({ request }) => {
      const term = new URL(request.url).searchParams.get("term") ?? TERM.code;
      if (term === LOADING_TERM.code) await delay("infinite");
      return HttpResponse.json(lists.get(term) ?? []);
    }),
    http.post("*/api/schedules", async ({ request }) => {
      const body = z.object({ name: z.string(), term: z.string() }).parse(await request.json());
      const created = buildSchedule({ id: 900 + (lists.get(body.term)?.length ?? 0), name: body.name, term: body.term, courses: [] });
      lists.set(body.term, [created, ...(lists.get(body.term) ?? [])]);
      return HttpResponse.json(created);
    }),
    http.post("*/api/schedules/:id/apply-changes", async ({ request, params }) => {
      const { changes } = z.object({ changes: z.array(changeSchema) }).parse(await request.json());
      (window.__specimenApplies ??= []).push(changes.map((change) => [change.action, change.section_id, change.old_section_id]));
      const schedule = [...lists.values()].flat().find((candidate) => candidate.id === Number(params.id));
      if (schedule === undefined) return HttpResponse.json({ detail: "Schedule not found" }, { status: 404 });
      await delay(900);
      const result = applyChanges(schedule, changes, unsaved);
      replace(result.schedule);
      return HttpResponse.json(result);
    }),
    http.get("*/api/watchlist", () => HttpResponse.json(watchlist)),
    http.post("*/api/watchlist", async ({ request }) => {
      const body = z.object({ section_id: z.number().int(), course_id: z.string(), term_code: z.string() }).parse(await request.json());
      if (watchlist.length >= 5) return HttpResponse.json({ detail: "Watchlist limit reached (5 per term)." }, { status: 429 });
      await delay(400);
      const id = Math.max(...watchlist.map((item) => item.id)) + 1;
      watchlist = [buildWatchlistItem({ id, section_id: body.section_id, course_id: body.course_id, section_code: null, status: "full" }), ...watchlist];
      return HttpResponse.json({ added: true });
    }),
    http.post("*/api/chat/upload", async ({ request }) => {
      const file = (await request.formData()).get("file");
      if (file === null || typeof file === "string") return HttpResponse.json({ detail: "No file" }, { status: 422 });
      (window.__specimenUploads ??= []).push({ name: file.name, type: file.type, size: file.size });
      await delay(400);
      return HttpResponse.json({
        file_id: `${String(window.__specimenUploads.length).padStart(12, "0")}_${file.type === "application/pdf" ? "pdf" : "img"}`,
        filename: file.name,
        file_type: file.type === "application/pdf" ? "pdf" : "image",
        context: `Read ${file.name}`,
      });
    }),
  ];
}
