import { describe, expect, it, vi } from "vitest";
import { callApi } from "@/test/api";
import { demoBackend } from "@/test/server";
import {
  rawAddCourse,
  rawAiAssist,
  rawAiMessages,
  rawAiThreadSummary,
  rawApplyResult,
  rawDeleted,
  rawObjectError,
  rawSchedule,
  rawValidationError,
} from "../contract";
import errorResponses from "../fixtures/authed/error-responses.json";
import schedule412Fixture from "../fixtures/authed/schedule-412-plan-a.json";
import aiAssistFixture from "../fixtures/authed/schedule-ai-assist-response.json";
import aiMessagesFixture from "../fixtures/authed/schedule-ai-thread-9310-messages.json";
import aiThreadsFixture from "../fixtures/authed/schedule-ai-threads.json";
import applyFixture from "../fixtures/authed/schedule-apply-changes-response.json";
import createFixture from "../fixtures/authed/schedule-create-response.json";
import syntheticFixture from "../fixtures/authed/schedule-synthetic-rooms-warnings-commutes.json";
import schedulesFixture from "../fixtures/authed/schedules.json";
import { addMessage } from "./chat";
import { BE01_ERROR_REPLY } from "./schedules";

const swapInFixture = aiAssistFixture.proposed_changes[0];

const getSchedule = async (id: number) => rawSchedule.parse((await callApi(`/api/schedules/${id}`)).body);
const scheduleIds = (body: unknown) => rawSchedule.array().parse(body).map((schedule) => schedule.id);
const selectTerm = async (termCode: string) => {
  expect((await callApi("/api/terms/select", { method: "POST", body: { term_code: termCode } })).status).toBe(200);
};

describe("reading schedules", () => {
  it("reproduces fixtures/authed/schedules.json and schedule-412 in the sparse catalogue, newest first", async () => {
    demoBackend.reset("sparse");
    // The fixture lists Backup first; the demo's Plan A is the newer schedule (seed.ts), so it comes first.
    expect((await callApi("/api/schedules?term=1271")).body).toEqual([...schedulesFixture].reverse());
    expect((await callApi("/api/schedules/412")).body).toEqual(schedule412Fixture);
  });

  it("lists only the requested term's schedules", async () => {
    expect(rawSchedule.array().parse((await callApi("/api/schedules?term=1271")).body).map((schedule) => schedule.id)).toEqual([412, 418]);
    expect((await callApi("/api/schedules?term=1275")).body).toEqual([]);
  });

  // The seeded saved term (1271) is also the server default, so these first move it to 1275.
  it("lists the student's saved term when none is given, not the server default", async () => {
    await selectTerm("1275");
    expect((await callApi("/api/schedules")).body).toEqual([]);
    demoBackend.db().account.user.selectedTerm = null;
    expect(scheduleIds((await callApi("/api/schedules")).body)).toEqual([412, 418]);
  });

  it("creates a schedule in the student's saved term when none is given, and lists it there", async () => {
    await selectTerm("1275");
    const created = rawSchedule.parse((await callApi("/api/schedules", { method: "POST", body: { name: "Spring plan" } })).body);
    expect(created).toMatchObject({ id: 421, term: "1275" });
    expect(scheduleIds((await callApi("/api/schedules")).body)).toEqual([421]);
    expect(scheduleIds((await callApi("/api/schedules?term=1271")).body)).toEqual([412, 418]);
  });

  it("labels conflicts by component and warns about each component the term offers and the plan lacks", async () => {
    const plan = await getSchedule(412);
    expect(plan.conflicts).toEqual(["CS 479 (LEC) conflicts with MATH 135 (TUT) on M"]);
    expect(plan.warnings).toEqual([
      "CS 341: Missing required TST section. Please add it to your schedule.",
      "CS 479: Missing required TST section. Please add it to your schedule.",
      "ECON 101: Missing required TST section. Please add it to your schedule.",
      "MATH 135: Missing required TST section. Please add it to your schedule.",
    ]);
    expect(plan.courses.find((row) => row.section_id === 5646)).toMatchObject({ date_start: "2027-01-11", date_end: "2027-04-12" });
  });

  it("answers 404 and the 422 path issue in the backend's shapes", async () => {
    const missing = await callApi("/api/schedules/999");
    expect([missing.status, missing.body]).toEqual([404, errorResponses["404-schedule"].body]);
    const invalid = await callApi("/api/schedules/plan-a");
    expect(rawValidationError.parse(invalid.body).detail[0]).toMatchObject({ type: "int_parsing", loc: ["path", "schedule_id"] });
  });
});

describe("changing schedules", () => {
  it("creates a schedule with the id the create fixture shows, in the saved term, and lists it first", async () => {
    const created = await callApi("/api/schedules", { method: "POST", body: { name: "Schedule 3" } });
    expect(created.body).toEqual(createFixture);
    expect(rawSchedule.array().parse((await callApi("/api/schedules")).body)[0]?.id).toBe(421);
  });

  it("requires a body even though every field is optional", async () => {
    const { status, body } = await callApi("/api/schedules", { method: "POST" });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail).toEqual([{ type: "missing", loc: ["body"], msg: "Field required", input: null }]);
  });

  it("renames, and deletes; a deleted schedule is gone from later reads", async () => {
    const renamed = rawSchedule.parse((await callApi("/api/schedules/418", { method: "PATCH", body: { name: "Backup" } })).body);
    expect(renamed.name).toBe("Backup");
    expect(rawDeleted.parse((await callApi("/api/schedules/418", { method: "DELETE" })).body)).toEqual({ deleted: true });
    expect((await callApi("/api/schedules/418")).status).toBe(404);
  });

  it("adds a section with HH:MM:SS times and returns only warnings; the next read shows it", async () => {
    const added = await callApi("/api/schedules/418/courses", { method: "POST", body: { section_id: 5912, course_id: "CS 341" } });
    expect(rawAddCourse.parse(added.body)).toEqual({
      added: true,
      warnings: [
        "CS 341: Missing required TUT section. Please add it to your schedule.",
        "CS 479: Missing required TST section. Please add it to your schedule.",
        "ECON 101: Missing required TST section. Please add it to your schedule.",
        "MATH 135: Missing required TUT section. Please add it to your schedule.",
        "MATH 135: Missing required TST section. Please add it to your schedule.",
      ],
    });
    const row = (await getSchedule(418)).courses.find((course) => course.section_id === 5912);
    expect(row).toMatchObject({ section_code: "TST 201", start_time: "18:00:00", end_time: "19:50:00", location: "UW U", date_start: "2027-02-22" });
  });

  it("stores the section's own seat counts, and the ones sent only where the section's are 0", async () => {
    const db = demoBackend.db();
    const stored = db.section("1271", "CS 341", 5912);
    if (stored === undefined) throw new Error("Section 5912 is missing from the catalogue.");
    expect([stored.seats_current, stored.seats_capacity].every((count) => count > 0)).toBe(true);
    const seatsOf = async (sectionId: number) => (await getSchedule(418)).courses.find((row) => row.section_id === sectionId);
    const add = (body: Record<string, unknown>) => callApi("/api/schedules/418/courses", { method: "POST", body });

    await add({ section_id: 5912, course_id: "CS 341", seats_current: 1, seats_capacity: 2 });
    expect(await seatsOf(5912)).toMatchObject({ seats_current: stored.seats_current, seats_capacity: stored.seats_capacity });

    // Every catalogue section has someone enrolled, so this one is given none for the test.
    await callApi("/api/schedules/418/courses/5912", { method: "DELETE" });
    vi.spyOn(db, "section").mockReturnValue({ ...stored, seats_current: 0, seats_capacity: 0 });
    await add({ section_id: 5912, course_id: "CS 341", seats_current: 12, seats_capacity: 40 });
    expect(await seatsOf(5912)).toMatchObject({ seats_current: 12, seats_capacity: 40 });
  });

  it("refuses a section from another term with the object-detail 400, and a duplicate with 409", async () => {
    const mismatch = await callApi("/api/schedules/412/courses", { method: "POST", body: { section_id: 5956, course_id: "CS 135" } });
    expect(mismatch.status).toBe(400);
    expect(rawObjectError.parse(mismatch.body).detail).toEqual({
      error: "term_mismatch",
      message: "That section doesn't belong to this schedule's term (1271).",
      schedule_term: "1271",
      course_id: "CS 135",
      section_id: 5956,
    });
    const duplicate = await callApi("/api/schedules/412/courses", { method: "POST", body: { section_id: 5607, course_id: "CS 341" } });
    expect([duplicate.status, duplicate.body]).toEqual([409, errorResponses["409-already-in-schedule"].body]);
  });

  it("validates the add body before looking the schedule up", async () => {
    const { status, body } = await callApi("/api/schedules/999/courses", { method: "POST", body: { section_id: "abc" } });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail.map((issue) => issue.loc)).toEqual([
      ["body", "section_id"],
      ["body", "course_id"],
    ]);
  });

  it("lists path and body issues in one 422, path first, as FastAPI does", async () => {
    const renamed = await callApi("/api/schedules/plan-a", { method: "PATCH", body: { name: 5 } });
    expect(rawValidationError.parse(renamed.body).detail.map((issue) => [issue.type, issue.loc])).toEqual([
      ["int_parsing", ["path", "schedule_id"]],
      ["string_type", ["body", "name"]],
    ]);
    const removed = await callApi("/api/schedules/plan-a/courses/x", { method: "DELETE" });
    expect(rawValidationError.parse(removed.body).detail.map((issue) => issue.loc)).toEqual([
      ["path", "schedule_id"],
      ["path", "section_id"],
    ]);
  });

  it("refuses an explicit null for a field that has a default but is not Optional", async () => {
    const { status, body } = await callApi("/api/schedules", { method: "POST", body: { name: null } });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail).toEqual([{ type: "string_type", loc: ["body", "name"], msg: "Input should be a valid string", input: null }]);
  });

  it("removes by class number, then answers 404 Course not in schedule", async () => {
    expect((await callApi("/api/schedules/412/courses/6247", { method: "DELETE" })).body).toEqual({ deleted: true });
    expect((await getSchedule(412)).conflicts).toEqual([]);
    const again = await callApi("/api/schedules/412/courses/6247", { method: "DELETE" });
    expect([again.status, again.body]).toEqual([404, errorResponses["404-course-not-in-schedule"].body]);
  });
});

describe("a schedule without a term", () => {
  // Only rows from before schedules stored a term have none.
  const dropTerm = (id: number) => {
    const schedule = demoBackend.db().schedule(id);
    if (schedule === undefined) throw new Error(`No seeded schedule ${id}.`);
    schedule.term = null;
  };

  it("joins no dates, even where the student's saved term has the sections", async () => {
    dropTerm(412);
    const plan = await getSchedule(412);
    expect(plan.term).toBeNull();
    expect(plan.courses.map((row) => [row.date_start, row.date_end])).toEqual(plan.courses.map(() => [null, null]));
  });

  // With the saved term (1275) unlike the server default (1271), these show which one each endpoint falls back to.
  it("reads with warnings checked against the server default", async () => {
    await selectTerm("1275");
    dropTerm(412);
    expect((await getSchedule(412)).warnings).toEqual([
      "CS 341: Missing required TST section. Please add it to your schedule.",
      "CS 479: Missing required TST section. Please add it to your schedule.",
      "ECON 101: Missing required TST section. Please add it to your schedule.",
      "MATH 135: Missing required TST section. Please add it to your schedule.",
    ]);
  });

  it("takes sections and warnings from the student's saved term in add-course and apply-changes", async () => {
    await selectTerm("1275");
    dropTerm(412);
    const added = await callApi("/api/schedules/412/courses", { method: "POST", body: { section_id: 5956, course_id: "CS 135" } });
    expect(added.status).toBe(200);
    const applied = rawApplyResult.parse((await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes: [] } })).body);
    expect(applied.schedule.courses.map((row) => row.course_id)).toContain("CS 135");
    expect(applied.schedule.warnings.filter((warning) => !warning.startsWith("CS 135"))).toEqual([]);
  });
});

// The backend falls back with Python's `or`, so an empty term counts as none.
describe("an empty term", () => {
  it("in the student's saved term falls back to the server default", async () => {
    expect((await callApi("/api/auth/profile", { method: "PUT", body: { selected_term: "" } })).status).toBe(200);
    expect(scheduleIds((await callApi("/api/schedules?term=")).body)).toEqual([412, 418]);
    const created = rawSchedule.parse((await callApi("/api/schedules", { method: "POST", body: { name: "Blank", term: "" } })).body);
    expect(created.term).toBe("1271");
  });

  it("on a schedule falls back to the student's saved term when sections are added", async () => {
    await selectTerm("1275");
    expect(rawSchedule.parse((await callApi("/api/schedules/412", { method: "PATCH", body: { term: "" } })).body).term).toBe("");
    const added = await callApi("/api/schedules/412/courses", { method: "POST", body: { section_id: 5956, course_id: "CS 135" } });
    expect(added.status).toBe(200);
  });
});

describe("apply-changes", () => {
  it("reproduces fixtures/authed/schedule-apply-changes-response.json for the fixture's swap (sparse)", async () => {
    demoBackend.reset("sparse");
    const { status, body } = await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes: [swapInFixture] } });
    expect(status).toBe(200);
    expect(body).toEqual(applyFixture);
  });

  it("brings the tight walks of the synthetic fixture once rooms are posted, as far as the real times allow", async () => {
    demoBackend.reset("posted");
    const applied = rawApplyResult.parse((await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes: [swapInFixture] } })).body);
    // The backend walks between neighbours in start order. ECON 101 LEC 002 has its real time now
    // (Mon Wed 14:30, as CS 479 LEC 002), so on Monday it, not the MATH 135 tutorial, follows CS 479,
    // and it is in MC like the tutorial: the backend times no walk inside one building, so the
    // fixture's walk from CS 479 to the tutorial is not one.
    const [mondayIn, , wednesdayIn] = syntheticFixture.commutes;
    expect(applied.schedule.commutes).toEqual([mondayIn, wednesdayIn]);
  });

  it("answers 200 with success false, the backend's sentence and its code for a section the term does not offer", async () => {
    const change = { action: "add", course_id: "CS 135", section_id: 5956 };
    const { status, body } = await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes: [change] } });
    expect(status).toBe(200);
    const [result] = rawApplyResult.parse(body).applied;
    expect(result).toEqual({ action: "add", course_id: "CS 135", success: false, error: "This section isn't offered in this schedule's term.", code: "term_mismatch" });
  });

  it("checks every change before writing, so a refused swap keeps its old section and an unknown action is refused (backend 5806acd)", async () => {
    const changes = [
      { action: "swap", course_id: "CS 479", section_id: 999999, old_section_id: 8503 },
      { action: "add", course_id: "CS 341", section_id: 5607 },
      { action: "drop", course_id: "ECON 101", section_id: 3105 },
      { action: "remove", course_id: "CS 341", section_id: 6000 },
      { action: "swap", course_id: "MATH 135", section_id: 5891, old_section_id: 5607 },
      { action: "swap", course_id: "CS 479", section_id: 6237, old_section_id: null },
    ];
    const result = rawApplyResult.parse((await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes } })).body);
    expect(result.applied.map((change) => [change.success, change.code])).toEqual([
      [false, "term_mismatch"],
      [false, "already_in_schedule"],
      [false, "unknown_action"],
      [false, "not_in_schedule"],
      [false, "not_in_schedule"],
      [false, "missing_section"],
    ]);
    const sections = result.schedule.courses.map((row) => row.section_id);
    expect(sections).toContain(8503);
    expect(sections).toContain(3105);
    expect(sections).toContain(5607);
  });

  it("writes the changes that pass, each against the schedule the changes before it leave", async () => {
    const changes = [
      { action: "swap", course_id: "CS 479", section_id: 6237, old_section_id: 8503 },
      { action: "remove", course_id: "CS 479", section_id: 6237 },
      { action: "add", course_id: "CS 479", section_id: 8503 },
    ];
    const result = rawApplyResult.parse((await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes } })).body);
    expect(result.applied.map((change) => change.success)).toEqual([true, true, true]);
    const sections = result.schedule.courses.map((row) => row.section_id);
    expect(sections).toContain(8503);
    expect(sections).not.toContain(6237);
  });

  it("in the apply-partial scenario finds the first section to add gone from the term, and writes the rest", async () => {
    demoBackend.reset("apply-partial");
    const changes = [
      { action: "swap", course_id: "CS 479", section_id: 6237, old_section_id: 8503 },
      { action: "remove", course_id: "MATH 135", section_id: 5646 },
    ];
    const result = rawApplyResult.parse((await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes } })).body);
    expect(result.applied.map((change) => [change.success, change.code])).toEqual([
      [false, "term_mismatch"],
      // The reworked backend sends both keys on every change, null on an applied one.
      [true, null],
    ]);
    const sections = result.schedule.courses.map((row) => row.section_id);
    expect(sections).toContain(8503);
    expect(sections).not.toContain(5646);
  });

  it("checks every proposal field, not only the ones it uses", async () => {
    const change = { action: "add", course_id: "CS 341", section_id: 5607, seats_current: "many", reason: 3 };
    const { status, body } = await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes: [change] } });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail.map((issue) => [issue.type, issue.loc])).toEqual([
      ["int_parsing", ["body", "changes", 0, "seats_current"]],
      ["string_type", ["body", "changes", 0, "reason"]],
    ]);
  });

  it("validates each change's required fields", async () => {
    const { status, body } = await callApi("/api/schedules/412/apply-changes", { method: "POST", body: { changes: [{ course_id: "CS 341" }, "swap"] } });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail.map((issue) => [issue.type, issue.loc])).toEqual([
      ["missing", ["body", "changes", 0, "action"]],
      ["model_attributes_type", ["body", "changes", 1]],
    ]);
  });
});

describe("Schedule AI", () => {
  it("lists a schedule's threads and their messages as the fixtures do (sparse)", async () => {
    demoBackend.reset("sparse");
    expect((await callApi("/api/schedules/412/ai-threads")).body).toEqual(aiThreadsFixture);
    expect((await callApi("/api/schedules/412/ai-threads/9310/messages")).body).toEqual(aiMessagesFixture);
    expect((await callApi("/api/schedules/418/ai-threads/9310/messages")).status).toBe(404);
  });

  it("proposes the fixture's swap for Plan A's clash, and returns the schedule without warnings (sparse)", async () => {
    demoBackend.reset("sparse");
    const { body } = await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Fix my conflict", thread_id: 9310 } });
    const reply = rawAiAssist.parse(body);
    const [proposal] = reply.proposed_changes;
    // Everything but the model's wording matches the fixture.
    expect(reply.proposed_changes).toEqual([{ ...swapInFixture, reason: proposal?.reason }]);
    expect(proposal?.reason).toContain("does not overlap");
    expect(reply.actions).toEqual([{ type: "swap", course_id: "CS 479", section_id: 6237, detail: reply.proposed_changes[0]?.reason }]);
    expect(reply).toMatchObject({ target_schedule_id: 412, target_schedule_name: "Plan A", thread_id: 9310, is_locked: false, messages_remaining: 18 });
    expect(reply.schedule).toEqual({ ...schedule412Fixture, warnings: [], commutes: [] });
  });

  it("creates a thread when none is given; the thread and both messages are visible afterwards", async () => {
    const reply = rawAiAssist.parse((await callApi("/api/schedules/418/ai-assist", { method: "POST", body: { message: "Add MATH 135" } })).body);
    expect(reply.thread_id).toBe(9322);
    expect(reply.proposed_changes.map((proposal) => [proposal.action, proposal.course_id])).toEqual([]);
    const threads = rawAiThreadSummary.array().parse((await callApi("/api/schedules/418/ai-threads")).body);
    expect(threads[0]).toMatchObject({ id: 9322, title: "Schedule AI — Backup (mostly online)", message_count: 2 });
    const messages = rawAiMessages.parse((await callApi("/api/schedules/418/ai-threads/9322/messages")).body);
    expect(messages.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  });

  it("proposes sections of a course the student asks for when the schedule has no clash", async () => {
    await callApi("/api/schedules/412/courses/6247", { method: "DELETE" });
    const reply = rawAiAssist.parse((await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Can you add HEALTH 105?" } })).body);
    expect(reply.proposed_changes.map((proposal) => [proposal.action, proposal.section_id])).toEqual([["add", 2927]]);
  });

  it("answers 404 for another schedule's thread, and 429 thread_locked with Schedule AI's own wording", async () => {
    const wrong = await callApi("/api/schedules/418/ai-assist", { method: "POST", body: { message: "Hi", thread_id: 9310 } });
    expect([wrong.status, wrong.body]).toEqual([404, errorResponses["404-ai-thread"].body]);
    const thread = demoBackend.db().thread(9310);
    if (thread !== undefined) thread.isLocked = true;
    const locked = await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Hi", thread_id: 9310 } });
    expect(locked.status).toBe(429);
    expect(rawObjectError.parse(locked.body).detail).toEqual({
      error: "thread_locked",
      message: "This conversation has reached its 20-message limit. Please start a new AI chat.",
    });
  });

  describe("its own 20-message limit, not chat's 15", () => {
    const ask = (message: string) => callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message, thread_id: 9310 } });
    /** Adds questions to thread 9310 (which starts with one) until it holds `count`. */
    const fillTo = (count: number) => {
      const db = demoBackend.db();
      while (db.userMessageCount(9310) < count) addMessage(db, 9310, "user", "filler");
    };

    it("stays open past chat's limit, locks with the twentieth question, then refuses with its own wording", async () => {
      fillTo(14);
      expect(rawAiAssist.parse((await ask("Question 15")).body)).toMatchObject({ is_locked: false, messages_remaining: 5 });
      fillTo(19);
      expect(rawAiAssist.parse((await ask("Question 20")).body)).toMatchObject({ is_locked: true, messages_remaining: 0 });
      const refused = await ask("Question 21");
      expect(refused.status).toBe(429);
      expect(rawObjectError.parse(refused.body).detail).toEqual({
        error: "thread_locked",
        message: "This conversation has reached its 20-message limit. Please start a new AI chat.",
      });
      const messages = rawAiMessages.parse((await callApi("/api/schedules/412/ai-threads/9310/messages")).body);
      expect(messages).toMatchObject({ is_locked: true, messages_remaining: 0 });
    });

    it("answers thread_message_limit at 20 for a full thread that is not locked", async () => {
      fillTo(20);
      const refused = await ask("One more");
      expect(refused.status).toBe(429);
      expect(rawObjectError.parse(refused.body).detail).toEqual({
        error: "thread_message_limit",
        message: "This conversation has reached its 20-message limit. Please start a new chat to continue.",
        messages_used: 20,
        limit: 20,
      });
    });
  });

  it("validates the path before checking the spending cap", async () => {
    demoBackend.db().account.usage.spendUsd = 5;
    const { status, body } = await callApi("/api/schedules/plan-a/ai-assist", { method: "POST", body: { message: "Hi" } });
    expect(status).toBe(422);
    expect(rawValidationError.parse(body).detail[0]?.loc).toEqual(["path", "schedule_id"]);
  });

  it("creates threads directly too", async () => {
    const created = rawAiThreadSummary.parse((await callApi("/api/schedules/412/ai-threads", { method: "POST" })).body);
    expect(created).toMatchObject({ id: 9322, schedule_id: 412, schedule_name: "Plan A", message_count: 0, is_locked: false });
  });

  it("models BE-01 only in its own scenario", async () => {
    expect(BE01_ERROR_REPLY).toContain("name 'time' is not defined");
    const working = await callApi("/api/schedules/412/ai-assist", { method: "POST", body: { message: "Hi" } });
    expect(working.status).toBe(200);
  });
});
