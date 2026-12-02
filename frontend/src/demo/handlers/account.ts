import { http } from "msw";
import { reworkedHealth } from "../catalog/fixtures";
import type { RawProfile, RawTermInfo, RawWatchlistItem } from "../contract";
import type { DemoDb, WatchRow } from "../db";
import { pyStr } from "../python";
import { type HandlerContext, isAgentReady, requireUser, signedInAccount } from "./context";
import { BackendError, handle, type IdParams, json } from "./http";
import { query, Validator } from "./validate";

/** Watched sections per student per term (`schedules.py`). */
const WATCHLIST_LIMIT = 5;

function activeTerms(db: DemoDb): RawTermInfo[] {
  return db.catalog.terms
    .filter((term) => term.isActive)
    .map((term) => ({ term_code: term.code, label: term.label, is_default: term.isDefault, is_active: term.isActive }));
}

function profileOf(db: DemoDb): RawProfile {
  const { user } = db.account;
  return {
    user_id: user.id,
    clerk_id: user.clerkId,
    email: user.email,
    name: user.name,
    // Never written by the backend (mismatch C10).
    avatar_url: null,
    program: user.program,
    year: user.year,
    subscription_tier: user.subscriptionTier,
    selected_term: user.selectedTerm,
  };
}

/** `get_watchlist`: the row joined with the term's section; a section missing from the term leaves blanks. */
function watchlistItem(db: DemoDb, row: WatchRow): RawWatchlistItem {
  const section = db.section(row.term, row.courseId, row.sectionId);
  const enrolled = section?.seats_current ?? 0;
  const capacity = section?.seats_capacity ?? 0;
  const fill = capacity > 0 ? enrolled / capacity : 0;
  return {
    id: row.id,
    section_id: row.sectionId,
    course_id: row.courseId,
    course_title: db.course(row.courseId)?.title ?? null,
    section_code: section?.section_code ?? null,
    professor: section?.professor || "TBA",
    day_pattern: section?.day_pattern ?? null,
    start_time: section?.start_time ?? null,
    end_time: section?.end_time ?? null,
    location: section?.location || "TBA",
    seats_current: enrolled,
    seats_capacity: capacity,
    status: fill >= 1 ? "full" : fill >= 0.9 ? "low" : "available",
    notify_enabled: row.notifyEnabled,
    last_notified_at: row.lastNotifiedAt === null ? null : pyStr(row.lastNotifiedAt),
  };
}

type ItemParams = IdParams<"itemId">;

/** Reads the `item_id` path parameter into a request's validator, before any body (FastAPI's order). */
const itemIdOf = (v: Validator, params: ItemParams) => v.integer(params.itemId, ["path", "item_id"]);

function watchById(db: DemoDb, id: number, notFoundDetail: string): WatchRow {
  const row = db.account.watchlist.find((candidate) => candidate.id === id);
  if (row === undefined) throw new BackendError(404, notFoundDetail);
  return row;
}

export function systemHandlers(context: HandlerContext) {
  return [
    http.get(
      "*/health",
      handle(context, () => {
        const ready = isAgentReady(context);
        return json({ ...reworkedHealth, status: ready ? "ok" : "degraded", agent_ready: ready });
      }),
    ),
    http.get(
      "*/api/ping",
      handle(context, () => json({ pong: true })),
    ),
  ];
}

export function accountHandlers(context: HandlerContext) {
  return [
    http.get(
      "*/api/terms",
      handle(context, ({ request }) => {
        const account = signedInAccount(context, request);
        const db = account ?? context.db();
        // With a valid token, the student's saved term, active or not; otherwise the server default.
        const saved = account === null ? null : account.account.user.selectedTerm;
        return json({ terms: activeTerms(db), current_term: saved || db.catalog.defaultTerm });
      }),
    ),
    http.post(
      "*/api/terms/select",
      handle(context, async ({ request }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const body = await v.body(request);
        const code = v.required(body, "term_code", v.string, "");
        v.done();
        if (!db.isActiveTerm(code)) throw new BackendError(400, `Term '${code}' is not available`);
        db.saveSelectedTerm(code);
        return json({ terms: activeTerms(db), current_term: code });
      }),
    ),
    http.get(
      "*/api/auth/profile",
      handle(context, ({ request }) => {
        const db = requireUser(context, request);
        return json(profileOf(db));
      }),
    ),
    http.put(
      "*/api/auth/profile",
      handle(context, async ({ request }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const body = await v.body(request);
        const patch = {
          name: v.optional(body, "name", v.string),
          program: v.optional(body, "program", v.string),
          year: v.optional(body, "year", v.integer),
          // Not checked against the active terms here, unlike POST /api/terms/select.
          selectedTerm: v.optional(body, "selected_term", v.string),
        };
        v.done();
        const { user } = db.account;
        // A field sent as null is ignored, so nothing can be cleared.
        if (patch.name !== null) user.name = patch.name;
        if (patch.program !== null) user.program = patch.program;
        if (patch.year !== null) user.year = patch.year;
        if (patch.selectedTerm !== null) db.saveSelectedTerm(patch.selectedTerm);
        return json(profileOf(db));
      }),
    ),
  ];
}

export function watchlistHandlers(context: HandlerContext) {
  return [
    http.get(
      "*/api/watchlist",
      handle(context, ({ request }) => {
        const db = requireUser(context, request);
        const term = db.accountTerm(query(request, "term"));
        const rows = db.account.watchlist.filter((row) => row.term === term).sort((a, b) => b.createdAt - a.createdAt);
        return json(rows.map((row) => watchlistItem(db, row)));
      }),
    ),
    http.post(
      "*/api/watchlist",
      handle(context, async ({ request }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const body = await v.body(request);
        const sectionId = v.required(body, "section_id", v.integer, 0);
        const courseId = v.required(body, "course_id", v.string, "");
        const termCode = v.optional(body, "term_code", v.string);
        v.done();
        const term = db.accountTerm(termCode);
        // A class number the term does not have could never alert, so the backend refuses it first
        // (since 2026-11-19); then the limit, a 429 with a string detail, before duplicates.
        if (db.section(term, courseId, sectionId) === undefined) {
          throw new BackendError(400, {
            error: "term_mismatch",
            message: `That section isn't offered in this term (${term}), so it can't be watched.`,
            term,
            course_id: courseId,
            section_id: sectionId,
          });
        }
        const inTerm = db.account.watchlist.filter((row) => row.term === term);
        if (inTerm.length >= WATCHLIST_LIMIT) throw new BackendError(429, `Watchlist limit reached (${WATCHLIST_LIMIT} max). Remove an item first.`);
        if (inTerm.some((row) => row.sectionId === sectionId && row.courseId === courseId)) throw new BackendError(409, "Already in watchlist");
        db.account.watchlist.push({ id: db.nextId("watch"), sectionId, courseId, term, notifyEnabled: false, lastNotifiedAt: null, createdAt: db.nowMicros() });
        return json({ added: true });
      }),
    ),
    http.delete<ItemParams>(
      "*/api/watchlist/:itemId",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const itemId = itemIdOf(v, params);
        v.done();
        const row = watchById(db, itemId, "Item not found");
        db.account.watchlist = db.account.watchlist.filter((candidate) => candidate !== row);
        return json({ deleted: true });
      }),
    ),
    http.post<ItemParams>(
      "*/api/watchlist/:itemId/notify",
      handle(context, async ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const itemId = itemIdOf(v, params);
        const body = await v.body(request);
        const enabled = v.required(body, "enabled", v.boolean, false);
        v.done();
        const row = watchById(db, itemId, "Watchlist item not found");
        row.notifyEnabled = enabled;
        // Turning an alert back on forgets when the last one was sent.
        if (enabled) row.lastNotifiedAt = null;
        return json({ id: row.id, notify_enabled: enabled });
      }),
    ),
  ];
}
