import { describe, expect, it, vi } from "vitest";
import { callApi } from "@/test/api";
import { demoBackend } from "@/test/server";
import {
  rawAdded,
  rawDeleted,
  rawHealth,
  rawNotifyToggle,
  rawPing,
  rawProfile,
  rawStringError,
  rawTerms,
  rawValidationError,
  rawWatchlistItem,
} from "../contract";
import { DEMO_USER } from "../demoSession";
import errorResponses from "../fixtures/authed/error-responses.json";
import watchlistFixture from "../fixtures/authed/watchlist.json";
import termsFixture from "../fixtures/public/terms.json";

describe("authentication on every protected route", () => {
  const protectedRoutes = [
    "/api/auth/profile",
    "/api/schedules",
    "/api/watchlist",
    "/api/chat/threads",
    "/api/chat/usage",
    "/api/chat/threads/9301",
    "/api/schedules/412/ai-threads",
  ];

  it.each(protectedRoutes)("%s without a token: 401 Not authenticated", async (path) => {
    const { status, body } = await callApi(path, { token: null });
    expect([status, body]).toEqual([401, errorResponses["401-not-authenticated"].body]);
  });

  it("a token that is not the demo's: 401 Invalid token, with X-Token-Invalid", async () => {
    const { status, headers, body } = await callApi("/api/auth/profile", { token: "not-a-jwt" });
    expect(status).toBe(401);
    expect(headers.get("X-Token-Invalid")).toBe("true");
    expect(rawStringError.parse(body).detail).toMatch(/^Invalid token: /);
  });
});

describe("another student's account (the two-accounts journey, G-15)", () => {
  const SECOND = "demo-token.second.student@uwaterloo.ca";

  it("starts empty under its own address, keeps its own changes, and never shows or touches the demo student's", async () => {
    expect((await callApi("/api/schedules?term=1271", { token: SECOND })).body).toEqual([]);
    expect((await callApi("/api/watchlist?term=1271", { token: SECOND })).body).toEqual([]);
    expect((await callApi("/api/chat/threads", { token: SECOND })).body).toEqual([]);
    expect((await callApi("/api/auth/profile", { token: SECOND })).body).toMatchObject({ email: "second.student@uwaterloo.ca" });

    const created = await callApi("/api/schedules", { method: "POST", token: SECOND, body: { name: "Mine", term: "1271" } });
    expect(created.status).toBe(200);
    expect(((await callApi("/api/schedules?term=1271", { token: SECOND })).body as { name: string }[]).map((schedule) => schedule.name)).toEqual(["Mine"]);
    expect(((await callApi("/api/schedules?term=1271")).body as { name: string }[]).map((schedule) => schedule.name)).not.toContain("Mine");
    expect((await callApi("/api/schedules?term=1271")).body).not.toEqual([]);
  });

  it("refuses a token that names no address, and starts every account afresh when the backend resets", async () => {
    expect((await callApi("/api/schedules", { token: "demo-token." })).status).toBe(401);
    await callApi("/api/schedules", { method: "POST", token: SECOND, body: { name: "Mine", term: "1271" } });
    demoBackend.reset();
    expect((await callApi("/api/schedules?term=1271", { token: SECOND })).body).toEqual([]);
  });
});

describe("terms", () => {
  it("answers anonymous requests with the server default (production's capture)", async () => {
    demoBackend.reset("sparse");
    expect((await callApi("/api/terms", { token: null })).body).toEqual(termsFixture);
  });

  it("answers a signed-in student with their saved term, even one that is no longer active", async () => {
    demoBackend.db().account.user.selectedTerm = "1265";
    const terms = rawTerms.parse((await callApi("/api/terms")).body);
    expect(terms.current_term).toBe("1265");
    expect(terms.terms.map((term) => term.term_code)).toEqual(["1271", "1275"]);
  });

  it("answers the server default for an empty saved term, which the backend treats as none", async () => {
    demoBackend.db().account.user.selectedTerm = "";
    expect(rawTerms.parse((await callApi("/api/terms")).body).current_term).toBe("1271");
  });

  it("treats a bad token as no token instead of failing", async () => {
    demoBackend.db().account.user.selectedTerm = "1275";
    const { status, body } = await callApi("/api/terms", { token: "expired" });
    expect(status).toBe(200);
    expect(rawTerms.parse(body).current_term).toBe("1271");
  });

  it("saves a term through the database's one save, from the term route and the profile route alike", async () => {
    const save = vi.spyOn(demoBackend.db(), "saveSelectedTerm");
    await callApi("/api/terms/select", { method: "POST", body: { term_code: "1275" } });
    await callApi("/api/auth/profile", { method: "PUT", body: { selected_term: "1271" } });
    expect(save.mock.calls).toEqual([["1275"], ["1271"]]);
  });

  it("saves a selection, and a later GET returns it", async () => {
    const selected = await callApi("/api/terms/select", { method: "POST", body: { term_code: "1275" } });
    expect(rawTerms.parse(selected.body).current_term).toBe("1275");
    expect(rawTerms.parse((await callApi("/api/terms")).body).current_term).toBe("1275");
  });

  it("refuses an inactive term with the string 400, and a missing field with the 422 array", async () => {
    const refused = await callApi("/api/terms/select", { method: "POST", body: { term_code: "1265" } });
    expect([refused.status, refused.body]).toEqual([400, errorResponses["400-term-not-available"].body]);
    const invalid = await callApi("/api/terms/select", { method: "POST", body: {} });
    expect(invalid.status).toBe(422);
    expect(rawValidationError.parse(invalid.body).detail).toEqual([{ type: "missing", loc: ["body", "term_code"], msg: "Field required", input: {} }]);
  });
});

describe("profile", () => {
  it("belongs to the signed-in demo student", async () => {
    const profile = rawProfile.parse((await callApi("/api/auth/profile")).body);
    expect(profile).toMatchObject({ clerk_id: DEMO_USER.id, email: DEMO_USER.email, avatar_url: null, selected_term: "1271" });
  });

  it("updates what is sent and ignores nulls, so nothing can be cleared", async () => {
    const updated = await callApi("/api/auth/profile", { method: "PUT", body: { program: "Mathematics", name: null, year: "3" } });
    expect(rawProfile.parse(updated.body)).toMatchObject({ program: "Mathematics", name: DEMO_USER.name, year: 3 });
    expect(rawProfile.parse((await callApi("/api/auth/profile")).body).program).toBe("Mathematics");
  });

  it("rejects a malformed body with the 422 array", async () => {
    const { status, body } = await callApi("/api/auth/profile", { method: "PUT", body: "{not json" });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail[0]?.type).toBe("json_invalid");
  });
});

describe("health and ping", () => {
  it("answer the captured shapes: /health as the reworked backend answers it", async () => {
    const health = rawHealth.parse((await callApi("/health", { token: null })).body);
    expect(health).toMatchObject({ status: "ok", agent_ready: true, api_pool: { live_keys: 117 }, clerk_keys: { loaded: true, last_error: null } });
    expect(health.api_pool.keys).toBeUndefined();
    expect(rawPing.parse((await callApi("/api/ping", { token: null })).body)).toEqual({ pong: true });
  });
});

describe("watchlist", () => {
  it("reproduces fixtures/authed/watchlist.json in the sparse catalogue", async () => {
    demoBackend.reset("sparse");
    expect((await callApi("/api/watchlist?term=1271")).body).toEqual(watchlistFixture);
  });

  it("joins the term's section, so the catalogue's details show up, posted ones included", async () => {
    const items = rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body);
    expect(items.find((item) => item.section_id === 5607)).toMatchObject({ section_code: "LEC 001", professor: "TBA", location: "UW U" });
    demoBackend.reset("posted");
    const posted = rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body);
    expect(posted.find((item) => item.section_id === 5607)).toMatchObject({ section_code: "LEC 001", professor: "Trevor Brown", location: "MC 2065" });
  });

  it("adds an item that later reads show first, alerts off; then refuses a duplicate with 409", async () => {
    expect(rawAdded.parse((await callApi("/api/watchlist", { method: "POST", body: { section_id: 5845, course_id: "CS 341" } })).body)).toEqual({ added: true });
    const [newest] = rawWatchlistItem.array().parse((await callApi("/api/watchlist?term=1271")).body);
    expect(newest).toMatchObject({ section_id: 5845, course_id: "CS 341", notify_enabled: false, last_notified_at: null, status: "available" });
    await callApi("/api/watchlist/233", { method: "DELETE" });
    const duplicate = await callApi("/api/watchlist", { method: "POST", body: { section_id: 5845, course_id: "CS 341" } });
    expect([duplicate.status, duplicate.body]).toEqual([409, errorResponses["409-already-in-watchlist"].body]);
  });

  it("checks the limit before duplicates: at five items, re-adding one answers 429, not 409", async () => {
    await callApi("/api/watchlist", { method: "POST", body: { section_id: 5845, course_id: "CS 341" } });
    const duplicate = await callApi("/api/watchlist", { method: "POST", body: { section_id: 5845, course_id: "CS 341" } });
    expect(duplicate.status).toBe(429);
  });

  it("refuses a class number the term does not have, before the limit: it could never alert (400 term_mismatch)", async () => {
    const response = await callApi("/api/watchlist", { method: "POST", body: { section_id: 6449, course_id: "CS 479" } });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      detail: {
        error: "term_mismatch",
        message: "That section isn't offered in this term (1271), so it can't be watched.",
        term: "1271",
        course_id: "CS 479",
        section_id: 6449,
      },
    });
    expect(rawWatchlistItem.array().parse((await callApi("/api/watchlist?term=1271")).body).map((item) => item.section_id)).not.toContain(6449);
  });

  it("allows five per term, then answers the string-detail 429", async () => {
    await callApi("/api/watchlist", { method: "POST", body: { section_id: 5845, course_id: "CS 341" } });
    const sixth = await callApi("/api/watchlist", { method: "POST", body: { section_id: 6073, course_id: "CS 479" } });
    expect([sixth.status, sixth.body]).toEqual([429, errorResponses["429-watchlist-limit"].body]);
    // Another term has its own five.
    const otherTerm = await callApi("/api/watchlist", { method: "POST", body: { section_id: 5956, course_id: "CS 135", term_code: "1275" } });
    expect(otherTerm.status).toBe(200);
  });

  it("shows a watch whose section the term does not have as blanks (a row saved before the backend checked)", async () => {
    const db = demoBackend.db();
    db.account.watchlist.push({ id: db.nextId("watch"), sectionId: 99999, courseId: "PSYCH 101", term: "1271", notifyEnabled: false, lastNotifiedAt: null, createdAt: db.nowMicros() });
    const [item] = rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body);
    expect(item).toMatchObject({ section_code: null, professor: "TBA", location: "TBA", seats_current: 0, seats_capacity: 0, status: "available" });
  });

  it("toggles an alert, and turning it on forgets when the last one was sent", async () => {
    const toggled = await callApi("/api/watchlist/219/notify", { method: "POST", body: { enabled: true } });
    expect(rawNotifyToggle.parse(toggled.body)).toEqual({ id: 219, notify_enabled: true });
    const item = rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body).find((candidate) => candidate.id === 219);
    expect(item).toMatchObject({ notify_enabled: true, last_notified_at: null });
  });

  it("removes an item, then answers 404 for it with each route's own text", async () => {
    expect(rawDeleted.parse((await callApi("/api/watchlist/228", { method: "DELETE" })).body)).toEqual({ deleted: true });
    expect(rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body).map((item) => item.id)).not.toContain(228);
    const again = await callApi("/api/watchlist/228", { method: "DELETE" });
    expect([again.status, again.body]).toEqual([404, errorResponses["404-watchlist-item"].body]);
    const notify = await callApi("/api/watchlist/228/notify", { method: "POST", body: { enabled: false } });
    expect([notify.status, notify.body]).toEqual([404, errorResponses["404-watchlist-item-notify"].body]);
  });

  it("validates the body and the path like FastAPI", async () => {
    const badBody = await callApi("/api/watchlist/219/notify", { method: "POST", body: { enabled: "maybe" } });
    expect(rawValidationError.parse(badBody.body).detail).toEqual([
      { type: "bool_parsing", loc: ["body", "enabled"], msg: "Input should be a valid boolean, unable to interpret input", input: "maybe" },
    ]);
    const badPath = await callApi("/api/watchlist/abc", { method: "DELETE" });
    expect(rawValidationError.parse(badPath.body).detail[0]).toMatchObject({ type: "int_parsing", loc: ["path", "item_id"], input: "abc" });
    const both = await callApi("/api/watchlist/abc/notify", { method: "POST", body: {} });
    expect(rawValidationError.parse(both.body).detail.map((issue) => issue.loc)).toEqual([
      ["path", "item_id"],
      ["body", "enabled"],
    ]);
  });

  it("is empty for a term with no watches", async () => {
    expect((await callApi("/api/watchlist?term=1275")).body).toEqual([]);
  });

  // The seeded saved term (1271) is also the server default, so these first move it to 1275.
  it("lists the student's saved term when none is given, not the server default", async () => {
    await callApi("/api/terms/select", { method: "POST", body: { term_code: "1275" } });
    expect((await callApi("/api/watchlist")).body).toEqual([]);
    demoBackend.db().account.user.selectedTerm = null;
    expect(rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body).map((item) => item.id)).toEqual([233, 231, 228, 219]);
  });

  it("adds to the student's saved term when none is given, where that term's section is joined", async () => {
    await callApi("/api/terms/select", { method: "POST", body: { term_code: "1275" } });
    expect((await callApi("/api/watchlist", { method: "POST", body: { section_id: 5956, course_id: "CS 135" } })).status).toBe(200);
    const [added] = rawWatchlistItem.array().parse((await callApi("/api/watchlist")).body);
    expect(added).toMatchObject({ section_id: 5956, course_id: "CS 135", section_code: "LEC 1", professor: "Zahra Ahmed" });
    expect(rawWatchlistItem.array().parse((await callApi("/api/watchlist?term=1271")).body).map((item) => item.section_id)).not.toContain(5956);
  });
});
