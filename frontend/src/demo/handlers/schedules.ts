import { http } from "msw";
import { scheduleAiReply } from "../ai";
import type { RawAiAssist, RawAiThreadSummary } from "../contract";
import type { DemoDb, ScheduleCourseRow, ScheduleRow, ThreadRow } from "../db";
import { pyStr } from "../python";
import { type ApplyChange, applyChanges, detectWarnings, scheduleItems, snapshotSection, toRawSchedule } from "../schedules";
import { addMessage, CHAT_ERROR_REPLY, createThread } from "./chat";
import { type HandlerContext, requireUser } from "./context";
import { BackendError, handle, type IdParams, internalServerError, json, notFound } from "./http";
import { AGENT_TIMEOUT_REPLY, checkSpending, checkThreadCount, checkThreadOpen, LIMITS, lockIfFull, recordUsage, scenarioTurnStatus } from "./limits";
import { query, Validator } from "./validate";

/** What the agent replied when `time` was not imported (BE-01), saved to the thread before the 500. */
export const BE01_ERROR_REPLY = "I encountered an error: name 'time' is not defined. Please try again.";

type ScheduleParams = IdParams<"scheduleId">;

/**
 * Reads the `schedule_id` path parameter into a request's validator. FastAPI lists path issues
 * before body issues in one 422, so a route reads it before its body.
 */
const scheduleIdOf = (v: Validator, params: ScheduleParams) => v.integer(params.scheduleId, ["path", "schedule_id"]);

function scheduleById(db: DemoDb, id: number): ScheduleRow {
  const schedule = db.schedule(id);
  if (schedule === undefined) throw notFound("Schedule not found");
  return schedule;
}

/** For the routes whose only input is the path. */
function findSchedule(db: DemoDb, params: ScheduleParams): ScheduleRow {
  const v = new Validator();
  const id = scheduleIdOf(v, params);
  v.done();
  return scheduleById(db, id);
}

function aiThreadSummary(db: DemoDb, thread: ThreadRow, schedule: ScheduleRow): RawAiThreadSummary {
  return {
    id: thread.id,
    title: thread.title,
    schedule_id: schedule.id,
    schedule_name: schedule.name,
    created_at: pyStr(thread.createdAt),
    message_count: db.messagesOf(thread.id).length,
    is_locked: thread.isLocked,
  };
}

/** A Schedule AI thread of this schedule. The backend does not check the thread's type. */
function scheduleThread(db: DemoDb, schedule: ScheduleRow, threadId: number): ThreadRow | undefined {
  return db.account.threads.find((thread) => thread.id === threadId && thread.scheduleId === schedule.id);
}

interface AddCourseRequest {
  sectionId: number;
  courseId: string;
  /** Used only where the stored section has no value (Python's `or`: a seat count of 0 counts as none). */
  given: Pick<ScheduleCourseRow, "sectionCode" | "professor" | "dayPattern" | "startTime" | "endTime" | "location" | "seatsCurrent" | "seatsCapacity">;
}

/** `ScheduleCourseAdd`, read into `v`; the caller calls `done()`. */
async function readAddCourse(v: Validator, request: Request): Promise<AddCourseRequest> {
  const body = await v.body(request);
  const addition: AddCourseRequest = {
    sectionId: v.required(body, "section_id", v.integer, 0),
    courseId: v.required(body, "course_id", v.string, ""),
    given: {
      sectionCode: v.optional(body, "section_code", v.string),
      professor: v.optional(body, "professor", v.string),
      dayPattern: v.optional(body, "day_pattern", v.string),
      startTime: v.optional(body, "start_time", v.string),
      endTime: v.optional(body, "end_time", v.string),
      location: v.optional(body, "location", v.string),
      seatsCurrent: v.defaulted(body, "seats_current", v.integer, 0),
      seatsCapacity: v.defaulted(body, "seats_capacity", v.integer, 0),
    },
  };
  // Accepted and checked, then dropped (mismatch B10).
  for (const field of ["date_start", "date_end"]) v.optional(body, field, v.string);
  return addition;
}

function addCourse(db: DemoDb, schedule: ScheduleRow, { sectionId, courseId, given }: AddCourseRequest) {
  const term = db.accountTerm(schedule.term);
  const section = db.section(term, courseId, sectionId);
  if (section === undefined) {
    throw new BackendError(400, {
      error: "term_mismatch",
      message: `That section doesn't belong to this schedule's term (${term}).`,
      schedule_term: term,
      course_id: courseId,
      section_id: sectionId,
    });
  }
  if (schedule.courses.some((row) => row.sectionId === sectionId && row.courseId === courseId)) {
    throw new BackendError(409, "Already in schedule");
  }
  const row = snapshotSection(db.nextId("scheduleCourse"), section, "addCourse");
  schedule.courses.push({
    ...row,
    sectionCode: row.sectionCode || given.sectionCode,
    professor: row.professor || given.professor,
    dayPattern: row.dayPattern || given.dayPattern,
    startTime: row.startTime ?? given.startTime,
    endTime: row.endTime ?? given.endTime,
    location: row.location || given.location,
    seatsCurrent: row.seatsCurrent || given.seatsCurrent,
    seatsCapacity: row.seatsCapacity || given.seatsCapacity,
  });
  return { added: true, warnings: detectWarnings(db, scheduleItems(db, schedule), term) };
}

/**
 * `ApplyChangesRequest`, read into `v`; the caller calls `done()`. Every `ScheduleChangeProposal`
 * field is checked, in the model's order, but only `action`, `course_id`, `section_id` and
 * `old_section_id` are used.
 */
async function readChanges(v: Validator, request: Request): Promise<ApplyChange[]> {
  const body = await v.body(request);
  return v.required(body, "changes", v.list, []).map((item, index): ApplyChange => {
    const at = ["body", "changes", index];
    const change = v.object(item, at);
    const text = (fields: readonly string[]) => fields.forEach((field) => v.optional(change, field, v.string, at));
    const action = v.required(change, "action", v.string, "", at);
    const courseId = v.required(change, "course_id", v.string, "", at);
    text(["course_title"]);
    v.optional(change, "course_credits", v.number, at);
    const sectionId = v.optional(change, "section_id", v.integer, at);
    text(["section_code", "component", "professor", "day_pattern", "start_time", "end_time", "location"]);
    for (const field of ["seats_current", "seats_capacity"]) v.defaulted(change, field, v.integer, 0, at);
    const oldSectionId = v.optional(change, "old_section_id", v.integer, at);
    text(["old_section_code", "old_professor", "old_day_pattern", "old_start_time", "old_end_time", "old_location", "reason"]);
    return { action, course_id: courseId, section_id: sectionId, old_section_id: oldSectionId };
  });
}

interface AssistRequest {
  message: string;
  threadId: number | null;
}

/** `AiAssistRequest`, read into `v`; the caller calls `done()`. */
async function readAssist(v: Validator, request: Request): Promise<AssistRequest> {
  const body = await v.body(request);
  const message = v.required(body, "message", v.string, "");
  // Accepted for context and not used, like `selected_term`: the schedule's own term wins.
  v.defaulted(body, "schedule_names", v.stringList, []);
  v.defaulted(body, "attachments", v.stringList, []);
  const threadId = v.optional(body, "thread_id", v.integer);
  v.optional(body, "selected_term", v.string);
  return { message, threadId };
}

function assist(context: HandlerContext, db: DemoDb, schedule: ScheduleRow, { message, threadId }: AssistRequest): RawAiAssist | Response {
  let thread: ThreadRow;
  if (threadId === null || threadId === 0) {
    checkThreadCount(db, "schedule_ai");
    thread = createThread(db, "schedule_ai", `Schedule AI — ${schedule.name}`, schedule.id);
  } else {
    const found = scheduleThread(db, schedule, threadId);
    if (found === undefined) throw notFound("AI thread not found");
    checkThreadOpen(db, found, "scheduleAi");
    thread = found;
  }
  const remaining = () => Math.max(0, LIMITS.scheduleAiMessagesPerThread - db.userMessageCount(thread.id));

  if (context.profile().scheduleAi === "down") {
    // BE-01: the first `time` call is inside the agent's try, so its error becomes the saved
    // reply; the next one is outside it, so the request then fails. No usage is recorded. The turn
    // is stored as the reworked backend stores a failed one.
    addMessage(db, thread.id, "user", message, { status: "error" });
    addMessage(db, thread.id, "assistant", BE01_ERROR_REPLY, { status: "error" });
    return internalServerError();
  }

  const status = scenarioTurnStatus(context, db, "scheduleAi");
  addMessage(db, thread.id, "user", message, { status });
  if (status === "error" || status === "timeout") {
    // HTTP 200 with an apology, no proposals, the turn stored with its status and counted against nothing.
    const apology = status === "timeout" ? AGENT_TIMEOUT_REPLY : CHAT_ERROR_REPLY;
    addMessage(db, thread.id, "assistant", apology, { status });
    return {
      response: apology,
      status,
      actions: [],
      proposed_changes: [],
      target_schedule_id: schedule.id,
      target_schedule_name: schedule.name,
      schedule: toRawSchedule(db, schedule, "aiAssist"),
      thread_id: thread.id,
      is_locked: thread.isLocked,
      messages_remaining: remaining(),
    };
  }

  const reply = scheduleAiReply(db, schedule, message, db.accountTerm(schedule.term));
  recordUsage(db, message, reply.answer);
  addMessage(db, thread.id, "assistant", reply.answer, { toolCalls: reply.toolCalls });
  const isLocked = lockIfFull(db, thread, LIMITS.scheduleAiMessagesPerThread);
  return {
    response: reply.answer,
    status: "ok",
    actions: reply.proposals.map((proposal) => ({
      type: proposal.action,
      course_id: proposal.course_id,
      section_id: proposal.section_id ?? 0,
      detail: proposal.reason || `${proposal.action.charAt(0).toUpperCase()}${proposal.action.slice(1)} ${proposal.course_id}`,
    })),
    proposed_changes: reply.proposals,
    target_schedule_id: schedule.id,
    target_schedule_name: schedule.name,
    // The unchanged schedule, built without warnings and commutes (mismatch C5).
    schedule: toRawSchedule(db, schedule, "aiAssist"),
    thread_id: thread.id,
    is_locked: isLocked,
    messages_remaining: remaining(),
  };
}

export function scheduleHandlers(context: HandlerContext) {
  return [
    http.get(
      "*/api/schedules",
      handle(context, ({ request }) => {
        const db = requireUser(context, request);
        const term = db.accountTerm(query(request, "term"));
        const schedules = db.account.schedules.filter((schedule) => schedule.term === term).sort((a, b) => b.createdAt - a.createdAt);
        return json(schedules.map((schedule) => toRawSchedule(db, schedule)));
      }),
    ),
    http.post(
      "*/api/schedules",
      handle(context, async ({ request }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const body = await v.body(request);
        const name = v.defaulted(body, "name", v.string, "My Schedule");
        const term = v.optional(body, "term", v.string);
        v.done();
        const schedule: ScheduleRow = {
          id: db.nextId("schedule"),
          name,
          term: db.accountTerm(term),
          createdAt: db.nowMicros(),
          courses: [],
        };
        db.account.schedules.push(schedule);
        return json({ id: schedule.id, name: schedule.name, term: schedule.term, courses: [], total_credits: 0, conflicts: [], warnings: [], commutes: [] });
      }),
    ),
    http.get<ScheduleParams>(
      "*/api/schedules/:scheduleId",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        return json(toRawSchedule(db, findSchedule(db, params)));
      }),
    ),
    http.patch<ScheduleParams>(
      "*/api/schedules/:scheduleId",
      handle(context, async ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const scheduleId = scheduleIdOf(v, params);
        const body = await v.body(request);
        const name = v.optional(body, "name", v.string);
        const term = v.optional(body, "term", v.string);
        v.done();
        const schedule = scheduleById(db, scheduleId);
        if (name !== null) schedule.name = name;
        if (term !== null) schedule.term = term;
        return json(toRawSchedule(db, schedule));
      }),
    ),
    http.delete<ScheduleParams>(
      "*/api/schedules/:scheduleId",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        const schedule = findSchedule(db, params);
        // Its Schedule AI threads stay behind, as they do in the backend.
        db.account.schedules = db.account.schedules.filter((candidate) => candidate !== schedule);
        return json({ deleted: true });
      }),
    ),
    http.post<ScheduleParams>(
      "*/api/schedules/:scheduleId/courses",
      handle(context, async ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const scheduleId = scheduleIdOf(v, params);
        const addition = await readAddCourse(v, request);
        v.done();
        return json(addCourse(db, scheduleById(db, scheduleId), addition));
      }),
    ),
    http.delete<IdParams<"scheduleId" | "sectionId">>(
      "*/api/schedules/:scheduleId/courses/:sectionId",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const scheduleId = scheduleIdOf(v, params);
        const sectionId = v.integer(params.sectionId, ["path", "section_id"]);
        v.done();
        const schedule = scheduleById(db, scheduleId);
        // By class number only, whatever the course (backend defect D7).
        const kept = schedule.courses.filter((row) => row.sectionId !== sectionId);
        if (kept.length === schedule.courses.length) throw notFound("Course not in schedule");
        schedule.courses = kept;
        return json({ deleted: true });
      }),
    ),
    http.get<ScheduleParams>(
      "*/api/schedules/:scheduleId/ai-threads",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        const schedule = findSchedule(db, params);
        const threads = db.account.threads
          .filter((thread) => thread.type === "schedule_ai" && thread.scheduleId === schedule.id)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        return json(threads.map((thread) => aiThreadSummary(db, thread, schedule)));
      }),
    ),
    http.post<ScheduleParams>(
      "*/api/schedules/:scheduleId/ai-threads",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        const schedule = findSchedule(db, params);
        checkThreadCount(db, "schedule_ai");
        checkSpending(db);
        return json(aiThreadSummary(db, createThread(db, "schedule_ai", `Schedule AI — ${schedule.name}`, schedule.id), schedule));
      }),
    ),
    http.get<IdParams<"scheduleId" | "threadId">>(
      "*/api/schedules/:scheduleId/ai-threads/:threadId/messages",
      handle(context, ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const scheduleId = scheduleIdOf(v, params);
        const threadId = v.integer(params.threadId, ["path", "thread_id"]);
        v.done();
        const thread = db.account.threads.find((candidate) => candidate.id === threadId && candidate.scheduleId === scheduleId);
        if (thread === undefined) throw notFound("Thread not found");
        const messages = [...db.messagesOf(thread.id)].sort((a, b) => a.createdAt - b.createdAt);
        return json({
          thread_id: thread.id,
          title: thread.title,
          is_locked: thread.isLocked,
          messages_remaining: Math.max(0, LIMITS.scheduleAiMessagesPerThread - db.userMessageCount(thread.id)),
          // Schedule AI stores no step limit; its turns end "ok", "timeout" or "error".
          messages: messages.map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            created_at: pyStr(message.createdAt),
            status: message.status === "step_limit" ? "ok" : message.status,
          })),
        });
      }),
    ),
    http.post<ScheduleParams>(
      "*/api/schedules/:scheduleId/ai-assist",
      handle(context, async ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const scheduleId = scheduleIdOf(v, params);
        const assistRequest = await readAssist(v, request);
        v.done();
        // The spending check comes before the schedule lookup.
        checkSpending(db);
        const result = assist(context, db, scheduleById(db, scheduleId), assistRequest);
        return result instanceof Response ? result : json(result);
      }),
    ),
    http.post<ScheduleParams>(
      "*/api/schedules/:scheduleId/apply-changes",
      handle(context, async ({ request, params }) => {
        const db = requireUser(context, request);
        const v = new Validator();
        const scheduleId = scheduleIdOf(v, params);
        const changes = await readChanges(v, request);
        v.done();
        const schedule = scheduleById(db, scheduleId);
        const applied = applyChanges(db, schedule, changes, { failFirstAddition: context.profile().applyChanges === "firstAdditionFails" });
        // HTTP 200 whatever happened to each change.
        return json({ applied, schedule: toRawSchedule(db, schedule, "applyChanges") });
      }),
    ),
  ];
}
