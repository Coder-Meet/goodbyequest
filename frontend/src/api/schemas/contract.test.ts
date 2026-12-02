/**
 * The contract test (map 5.11): every file under src/demo/fixtures/ is mapped here, explicitly,
 * to the schema its content must parse with, or to the reason it is not an API response. A
 * fixture that does not parse is a schema bug or a broken fixture: fix whichever is wrong, never
 * loosen a schema to make a fixture pass.
 */
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { normalizeChatReply, normalizeThread } from "@/domain/chat";
import { matchApplyResults, normalizeProposal } from "@/domain/proposal";
import { normalizeSchedule } from "@/domain/schedule";
import { normalizeScheduleAiConversation, normalizeScheduleAiReply } from "@/domain/scheduleAi";
import { buildProposal } from "@/test/factories";
import {
  rawAddCourse,
  rawAiAssist,
  rawAiMessages,
  rawApplyResult,
  rawChatResponse,
  rawCourseDetail,
  rawHealth,
  rawObjectError,
  rawSchedule,
  rawSeats,
  rawSectionsList,
  rawThreadDetail,
  rawUsage,
  rawWatchlistItem,
} from "@/demo/contract";
import errorResponses from "@/demo/fixtures/authed/error-responses.json";
import reworkedAiAssist from "@/demo/fixtures/reworked/ai-assist-status-error.json";
import reworkedAiMessages from "@/demo/fixtures/reworked/ai-thread-messages-status-error.json";
import reworkedApply from "@/demo/fixtures/reworked/apply-changes-error-code-null.json";
import reworkedChat from "@/demo/fixtures/reworked/chat-message-status-error.json";
import reworkedThread from "@/demo/fixtures/reworked/chat-thread-status-error.json";
import reworkedHealth from "@/demo/fixtures/reworked/health.json";
import reworkedSchedules from "@/demo/fixtures/reworked/schedules-total-credits-null.json";
import reworkedSeats from "@/demo/fixtures/reworked/seats-cs-341-waitlist-null.json";
import reworkedNoEmail from "@/demo/fixtures/reworked/watchlist-notify-409-no-email-address.json";
import chat from "@/demo/fixtures/chat.json";
import schedule from "@/demo/fixtures/schedule.fixtures.json";
import watchlistSettings from "@/demo/fixtures/watchlist-settings.json";
import { chatResponseSchema, fileUploadResponseSchema, threadDetailSchema, threadSummariesSchema, threadSummarySchema } from "./chat";
import { deletedResponseSchema, errorBodySchema } from "./common";
import {
  courseDetailResponseSchema,
  courseProfessorsSchema,
  courseSchema,
  courseSearchResultSchema,
  courseSuggestionsSchema,
  sectionsListResponseSchema,
  seatsResponseSchema,
} from "./courses";
import { professorDetailResponseSchema } from "./professors";
import { userProfileSchema } from "./profile";
import {
  aiAssistResponseSchema,
  applyChangesResponseSchema,
  scheduleAiMessagesSchema,
  scheduleAiThreadsSchema,
  scheduleCourseAddResponseSchema,
  scheduleResponseSchema,
  schedulesResponseSchema,
} from "./schedules";
import { healthResponseSchema } from "./system";
import { termsResponseSchema } from "./terms";
import { usageSummarySchema } from "./usage";
import { notifyToggleResponseSchema, watchlistAddResponseSchema, watchlistResponseSchema } from "./watchlist";

type Expectation = { parsesWith: z.ZodTypeAny } | { notAResponse: string };

interface Entry {
  label: string;
  value: unknown;
  expect: Expectation;
}

const fromFile = (expectation: Expectation) => ({ kind: "file" as const, expectation });

/** A file that holds several examples, keyed by what they show; every key must be listed. */
function area(entries: Record<string, Entry[]>) {
  return { kind: "area" as const, entries };
}

const note = (reason: string): Expectation => ({ notAResponse: reason });
const each = (label: string, values: Record<string, unknown> | unknown[], expectation: Expectation): Entry[] =>
  Object.entries(values).map(([key, value]) => ({ label: `${label} ${key}`, value, expect: expectation }));
const one = (label: string, value: unknown, expectation: Expectation): Entry[] => [{ label, value, expect: expectation }];

const course = (folder: string, name: string) => ({
  [`${folder}/course-${name}-base.json`]: fromFile({ parsesWith: courseSchema }),
  [`${folder}/course-${name}-detail.json`]: fromFile({ parsesWith: courseDetailResponseSchema }),
  [`${folder}/course-${name}-professors.json`]: fromFile({ parsesWith: courseProfessorsSchema }),
  [`${folder}/course-${name}-seats.json`]: fromFile({ parsesWith: seatsResponseSchema }),
  [`${folder}/course-${name}-sections.json`]: fromFile({ parsesWith: sectionsListResponseSchema }),
});

/** One capture run against production's public endpoints: `public/` (morning) and `live/` (evening). */
const capture = (folder: string) => ({
  [`${folder}/_request-log.json`]: fromFile(note("The capture run’s log of statuses and timings.")),
  ...course(folder, "bet-210"),
  ...course(folder, "cs-341"),
  ...course(folder, "cs-479"),
  ...course(folder, "econ-101"),
  ...course(folder, "health-105"),
  ...course(folder, "math-135"),
  [`${folder}/course-not-found-404.json`]: fromFile({ parsesWith: errorBodySchema }),
  [`${folder}/health.json`]: fromFile({ parsesWith: healthResponseSchema }),
  [`${folder}/professor-11983-unknown.json`]: fromFile({ parsesWith: professorDetailResponseSchema }),
  [`${folder}/professor-2209-doug-sparkes.json`]: fromFile({ parsesWith: professorDetailResponseSchema }),
  [`${folder}/professor-7243-trevor-brown.json`]: fromFile({ parsesWith: professorDetailResponseSchema }),
  [`${folder}/search-all-sort-reviews-page1-limit5-offset0.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/search-all-sort-reviews-page2-limit5-offset5.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/search-breadth-humanities-minrating4-easy.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/search-empty-result.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/search-faculty-math-level300-offered-sort-code.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/search-q-cs-default.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/search-q-machine-learning-sort-rating.json`]: fromFile({ parsesWith: courseSearchResultSchema }),
  [`${folder}/suggest-q-cs3.json`]: fromFile({ parsesWith: courseSuggestionsSchema }),
  [`${folder}/suggest-q-econ-limit5.json`]: fromFile({ parsesWith: courseSuggestionsSchema }),
  [`${folder}/terms.json`]: fromFile({ parsesWith: termsResponseSchema }),
});

const FIXTURES = {
  // Captured from production, 2026-11-19: in the morning, and in the evening after the term-1271
  // repair (canonical codes, times and dates), with three more courses' sections.
  ...capture("public"),
  ...capture("live"),
  "live/course-cs-135-sections.json": fromFile({ parsesWith: sectionsListResponseSchema }),
  "live/course-ece-457c-sections.json": fromFile({ parsesWith: sectionsListResponseSchema }),
  "live/course-stat-231-sections.json": fromFile({ parsesWith: sectionsListResponseSchema }),

  // Hand-written to the backend models.
  "authed/chat-message-response-warming-up.json": fromFile({ parsesWith: chatResponseSchema }),
  "authed/chat-message-response-with-schedule-proposals.json": fromFile({ parsesWith: chatResponseSchema }),
  "authed/chat-message-response.json": fromFile({ parsesWith: chatResponseSchema }),
  "authed/chat-thread-9254-breadth-electives.json": fromFile({ parsesWith: threadDetailSchema }),
  "authed/chat-thread-9288-cs341-sections-with-proposal.json": fromFile({ parsesWith: threadDetailSchema }),
  "authed/chat-thread-9301-cs479-prereqs.json": fromFile({ parsesWith: threadDetailSchema }),
  "authed/chat-thread-create-response.json": fromFile({ parsesWith: threadSummarySchema }),
  "authed/chat-threads.json": fromFile({ parsesWith: threadSummariesSchema }),
  "authed/chat-upload-response-pdf.json": fromFile({ parsesWith: fileUploadResponseSchema }),
  "authed/chat-usage.json": fromFile({ parsesWith: usageSummarySchema }),
  "authed/delete-response.json": fromFile({ parsesWith: deletedResponseSchema }),
  "authed/error-responses.json": area(
    Object.fromEntries(
      Object.entries(errorResponses).map(([key, { body }]) => [
        key,
        one(`error-responses ${key}`, body, typeof body === "string" ? note("The plain-text 500: not JSON, read by the status alone (errors.test.ts).") : { parsesWith: errorBodySchema }),
      ]),
    ),
  ),
  "authed/profile.json": fromFile({ parsesWith: userProfileSchema }),
  "authed/schedule-412-plan-a.json": fromFile({ parsesWith: scheduleResponseSchema }),
  "authed/schedule-add-course-response.json": fromFile({ parsesWith: scheduleCourseAddResponseSchema }),
  "authed/schedule-ai-assist-response.json": fromFile({ parsesWith: aiAssistResponseSchema }),
  "authed/schedule-ai-thread-9310-messages.json": fromFile({ parsesWith: scheduleAiMessagesSchema }),
  "authed/schedule-ai-threads.json": fromFile({ parsesWith: scheduleAiThreadsSchema }),
  "authed/schedule-apply-changes-response.json": fromFile({ parsesWith: applyChangesResponseSchema }),
  "authed/schedule-create-response.json": fromFile({ parsesWith: scheduleResponseSchema }),
  "authed/schedule-synthetic-rooms-warnings-commutes.json": fromFile({ parsesWith: scheduleResponseSchema }),
  "authed/schedules.json": fromFile({ parsesWith: schedulesResponseSchema }),
  "authed/terms-select-response.json": fromFile({ parsesWith: termsResponseSchema }),
  "authed/watchlist-add-response.json": fromFile({ parsesWith: watchlistAddResponseSchema }),
  "authed/watchlist-notify-toggle-response.json": fromFile({ parsesWith: notifyToggleResponseSchema }),
  "authed/watchlist.json": fromFile({ parsesWith: watchlistResponseSchema }),

  // Captured from the reworked backend in the release rehearsal, 2026-11-27 (rehearsal/state3/net and
  // the State 2 probes, against a copy of production's data): the shapes the cutover will meet. Nothing
  // in them names a person. One edit: the rehearsal's browser shim had turned the Schedule AI answer's
  // `schedule.total_credits` null into 0 before the body was saved; it is null again, as sent.
  "reworked/ai-assist-status-error.json": fromFile({ parsesWith: aiAssistResponseSchema }),
  "reworked/ai-thread-messages-status-error.json": fromFile({ parsesWith: scheduleAiMessagesSchema }),
  "reworked/apply-changes-error-code-null.json": fromFile({ parsesWith: applyChangesResponseSchema }),
  "reworked/chat-message-status-error.json": fromFile({ parsesWith: chatResponseSchema }),
  "reworked/chat-thread-status-error.json": fromFile({ parsesWith: threadDetailSchema }),
  "reworked/detail-cs-341.json": fromFile({ parsesWith: courseDetailResponseSchema }),
  "reworked/health.json": fromFile({ parsesWith: healthResponseSchema }),
  "reworked/schedule-add-course.json": fromFile({ parsesWith: scheduleCourseAddResponseSchema }),
  "reworked/schedules-total-credits-null.json": fromFile({ parsesWith: schedulesResponseSchema }),
  "reworked/seats-cs-341-waitlist-null.json": fromFile({ parsesWith: seatsResponseSchema }),
  "reworked/seats-gene-23r-not-offered.json": fromFile({ parsesWith: seatsResponseSchema }),
  "reworked/sections-cs-341.json": fromFile({ parsesWith: sectionsListResponseSchema }),
  "reworked/sections-gene-23r-not-offered.json": fromFile({ parsesWith: sectionsListResponseSchema }),
  "reworked/usage.json": fromFile({ parsesWith: usageSummarySchema }),
  "reworked/watchlist-notify-409-no-email-address.json": fromFile({ parsesWith: errorBodySchema }),
  "reworked/watchlist.json": fromFile({ parsesWith: watchlistResponseSchema }),

  // An earlier capture (top level of the fixtures folder).
  "course-detail-404.json": fromFile({ parsesWith: errorBodySchema }),
  "course-detail-cs135.json": fromFile({ parsesWith: courseDetailResponseSchema }),
  "course-seats-cs135.json": fromFile({ parsesWith: seatsResponseSchema }),
  "course-sections-cs135.json": fromFile({ parsesWith: sectionsListResponseSchema }),
  "course-sections-not-offered-fr424a.json": fromFile({ parsesWith: sectionsListResponseSchema }),
  "courses-search-default.json": fromFile({ parsesWith: courseSearchResultSchema }),
  "courses-search-filtered.json": fromFile({ parsesWith: courseSearchResultSchema }),
  "courses-search-q-cs135.json": fromFile({ parsesWith: courseSearchResultSchema }),
  "professor-404.json": fromFile({ parsesWith: errorBodySchema }),
  "professor-6163.json": fromFile({ parsesWith: professorDetailResponseSchema }),
  "professor-invalid-id-422.json": fromFile({ parsesWith: errorBodySchema }),

  // Area files written from the old client's types, several examples each.
  "chat.json": area({
    _note: one("chat _note", chat._note, note("A note about the file.")),
    "GET /api/chat/threads?thread_type=chat": one("chat threads", chat["GET /api/chat/threads?thread_type=chat"], { parsesWith: threadSummariesSchema }),
    "POST /api/chat/threads": [
      { label: "chat create thread request", value: chat["POST /api/chat/threads"].request, expect: note("A request body.") },
      { label: "chat create thread response", value: chat["POST /api/chat/threads"].response, expect: { parsesWith: threadSummarySchema } },
    ],
    "GET /api/chat/threads/412": one("chat thread 412", chat["GET /api/chat/threads/412"], { parsesWith: threadDetailSchema }),
    "GET /api/chat/threads/377 (empty thread)": one("chat empty thread", chat["GET /api/chat/threads/377 (empty thread)"], { parsesWith: threadDetailSchema }),
    "POST /api/chat/upload (pdf)": one("chat upload pdf", chat["POST /api/chat/upload (pdf)"], { parsesWith: fileUploadResponseSchema }),
    "POST /api/chat/upload (image)": one("chat upload image", chat["POST /api/chat/upload (image)"], { parsesWith: fileUploadResponseSchema }),
    "POST /api/chat/upload errors": each("chat upload error", chat["POST /api/chat/upload errors"].map(({ body }) => body), { parsesWith: errorBodySchema }),
    "POST /api/chat/message": [
      { label: "chat message request", value: chat["POST /api/chat/message"].request, expect: note("A request body.") },
      { label: "chat message response", value: chat["POST /api/chat/message"].response, expect: { parsesWith: chatResponseSchema } },
      { label: "chat message expectation", value: chat["POST /api/chat/message"]._expect, expect: note("What the page should render.") },
    ],
    "POST /api/chat/message (last allowed message in thread)": one("chat last message", chat["POST /api/chat/message (last allowed message in thread)"], { parsesWith: chatResponseSchema }),
    "POST /api/chat/message (agent warming up)": one("chat warming up", chat["POST /api/chat/message (agent warming up)"], { parsesWith: chatResponseSchema }),
    "POST /api/chat/message (text that must be hidden)": one("chat hidden text", chat["POST /api/chat/message (text that must be hidden)"], { parsesWith: chatResponseSchema }),
    "POST /api/chat/message (unknown proposal action, crashes the current card)": one(
      "chat unknown action",
      chat["POST /api/chat/message (unknown proposal action, crashes the current card)"],
      { parsesWith: chatResponseSchema },
    ),
    "429 responses (status 429)": each("chat 429", chat["429 responses (status 429)"], { parsesWith: errorBodySchema }),
    "404 responses": each("chat 404", chat["404 responses"], { parsesWith: errorBodySchema }),
    "DELETE /api/chat/threads/412": one("chat delete", chat["DELETE /api/chat/threads/412"], { parsesWith: deletedResponseSchema }),
    "GET /api/schedules": one("chat schedules", chat["GET /api/schedules"], { parsesWith: schedulesResponseSchema }),
    "GET /api/schedules (user has none; triggers the refetch loop in the current card)": one(
      "chat no schedules",
      chat["GET /api/schedules (user has none; triggers the refetch loop in the current card)"],
      { parsesWith: schedulesResponseSchema },
    ),
    "POST /api/schedules/21/apply-changes": each("chat apply", chat["POST /api/schedules/21/apply-changes"], { parsesWith: applyChangesResponseSchema }),
    "localStorage['coursematch-chat-storage'] (current shape, no version migration)": one(
      "chat legacy storage",
      chat["localStorage['coursematch-chat-storage'] (current shape, no version migration)"],
      note("The old browser storage blob, which the legacy migration (WP-03) deletes."),
    ),
  }),
  "schedule.fixtures.json": area({
    _about: one("schedule _about", schedule._about, note("A note about the file.")),
    "GET /api/schedules?term=1261": one("schedule list", schedule["GET /api/schedules?term=1261"], { parsesWith: schedulesResponseSchema }),
    "POST /api/schedules (response)": one("schedule create", schedule["POST /api/schedules (response)"], { parsesWith: scheduleResponseSchema }),
    "POST /api/schedules/7/courses (response)": one("schedule add", schedule["POST /api/schedules/7/courses (response)"], { parsesWith: scheduleCourseAddResponseSchema }),
    "POST /api/schedules/7/ai-assist (response)": one("schedule ai-assist", schedule["POST /api/schedules/7/ai-assist (response)"], {
      parsesWith: aiAssistResponseSchema,
    }),
    "POST /api/schedules/7/apply-changes (response, partial failure)": one(
      "schedule apply",
      schedule["POST /api/schedules/7/apply-changes (response, partial failure)"],
      { parsesWith: applyChangesResponseSchema },
    ),
    "GET /api/schedules/7/ai-threads": one("schedule ai threads", schedule["GET /api/schedules/7/ai-threads"], { parsesWith: scheduleAiThreadsSchema }),
    "GET /api/schedules/7/ai-threads/41/messages": one("schedule ai messages", schedule["GET /api/schedules/7/ai-threads/41/messages"], { parsesWith: scheduleAiMessagesSchema }),
    "POST /api/chat/upload (response)": one("schedule upload", schedule["POST /api/chat/upload (response)"], { parsesWith: fileUploadResponseSchema }),
    "error bodies": each("schedule error", schedule["error bodies"], { parsesWith: errorBodySchema }),
    "day_pattern values the parser must handle": one("schedule day patterns", schedule["day_pattern values the parser must handle"], note("Expected parser output; used by src/domain/dayPattern.test.ts.")),
    "ics expectations for schedule 7 (correct behaviour, America/Toronto)": one(
      "schedule ics",
      schedule["ics expectations for schedule 7 (correct behaviour, America/Toronto)"],
      note("Expected calendar export output, for the Schedule page’s tests (WP-16)."),
    ),
  }),
  "watchlist-settings.json": area({
    _note: one("watchlist _note", watchlistSettings._note, note("A note about the file.")),
    "GET /api/terms": one("watchlist terms", watchlistSettings["GET /api/terms"], { parsesWith: termsResponseSchema }),
    "POST /api/terms/select": [
      { label: "select request", value: watchlistSettings["POST /api/terms/select"].request, expect: note("A request body.") },
      { label: "select 200", value: watchlistSettings["POST /api/terms/select"]["200"], expect: { parsesWith: termsResponseSchema } },
      { label: "select 400", value: watchlistSettings["POST /api/terms/select"]["400"], expect: { parsesWith: errorBodySchema } },
    ],
    "GET /api/watchlist?term=1261": [
      { label: "watchlist mixed", value: watchlistSettings["GET /api/watchlist?term=1261"]["200_mixed"], expect: { parsesWith: watchlistResponseSchema } },
      { label: "watchlist empty", value: watchlistSettings["GET /api/watchlist?term=1261"]["200_empty"], expect: { parsesWith: watchlistResponseSchema } },
      { label: "watchlist 401", value: watchlistSettings["GET /api/watchlist?term=1261"]["401"], expect: { parsesWith: errorBodySchema } },
    ],
    "POST /api/watchlist": [
      { label: "watch request", value: watchlistSettings["POST /api/watchlist"].request, expect: note("A request body.") },
      { label: "watch 200", value: watchlistSettings["POST /api/watchlist"]["200"], expect: { parsesWith: watchlistAddResponseSchema } },
      { label: "watch 409", value: watchlistSettings["POST /api/watchlist"]["409"], expect: { parsesWith: errorBodySchema } },
      { label: "watch 429", value: watchlistSettings["POST /api/watchlist"]["429"], expect: { parsesWith: errorBodySchema } },
    ],
    "DELETE /api/watchlist/41": [
      { label: "unwatch 200", value: watchlistSettings["DELETE /api/watchlist/41"]["200"], expect: { parsesWith: deletedResponseSchema } },
      { label: "unwatch 404", value: watchlistSettings["DELETE /api/watchlist/41"]["404"], expect: { parsesWith: errorBodySchema } },
    ],
    "POST /api/watchlist/41/notify": [
      { label: "notify request", value: watchlistSettings["POST /api/watchlist/41/notify"].request, expect: note("A request body.") },
      { label: "notify 200", value: watchlistSettings["POST /api/watchlist/41/notify"]["200"], expect: { parsesWith: notifyToggleResponseSchema } },
      { label: "notify 404", value: watchlistSettings["POST /api/watchlist/41/notify"]["404"], expect: { parsesWith: errorBodySchema } },
    ],
    "GET /api/chat/usage": each("usage", watchlistSettings["GET /api/chat/usage"], { parsesWith: usageSummarySchema }),
    localStorage: one("watchlist legacy storage", watchlistSettings.localStorage, note("Old browser storage values, read by the legacy migration (WP-03).")),
  }),
};

const FOLDER = "/src/demo/fixtures/";
const filesOnDisk = import.meta.glob<unknown>("/src/demo/fixtures/**/*.json", { eager: true, import: "default" });
const onDisk = new Map(Object.entries(filesOnDisk).map(([path, value]) => [path.slice(FOLDER.length), value]));

function entriesOf(name: string, mapping: (typeof FIXTURES)[keyof typeof FIXTURES]): Entry[] {
  if (mapping.kind === "area") return Object.values(mapping.entries).flat();
  return [{ label: name, value: onDisk.get(name), expect: mapping.expectation }];
}

const ALL_ENTRIES: Entry[] = Object.entries(FIXTURES).flatMap(([name, mapping]) => entriesOf(name, mapping));
const issuePaths = (error: z.ZodError) => [...new Set(error.issues.map((issue) => issue.path.join(".")))].sort();

/**
 * The demo's strict wire contract (src/demo/contract.ts) against every body captured from the
 * reworked backend: the mock backend answers to it, so it must describe what the cutover meets,
 * extra keys included.
 */
describe("contract: the demo’s wire contract accepts the reworked backend’s answers as captured", () => {
  const WIRE: Readonly<Record<string, z.ZodTypeAny>> = {
    "reworked/ai-assist-status-error.json": rawAiAssist,
    "reworked/ai-thread-messages-status-error.json": rawAiMessages,
    "reworked/apply-changes-error-code-null.json": rawApplyResult,
    "reworked/chat-message-status-error.json": rawChatResponse,
    "reworked/chat-thread-status-error.json": rawThreadDetail,
    "reworked/detail-cs-341.json": rawCourseDetail,
    "reworked/health.json": rawHealth,
    "reworked/schedule-add-course.json": rawAddCourse,
    "reworked/schedules-total-credits-null.json": rawSchedule.array(),
    "reworked/seats-cs-341-waitlist-null.json": rawSeats,
    "reworked/seats-gene-23r-not-offered.json": rawSeats,
    "reworked/sections-cs-341.json": rawSectionsList,
    "reworked/sections-gene-23r-not-offered.json": rawSectionsList,
    "reworked/usage.json": rawUsage,
    "reworked/watchlist-notify-409-no-email-address.json": rawObjectError,
    "reworked/watchlist.json": rawWatchlistItem.array(),
  };

  it("names every reworked capture", () => {
    expect(Object.keys(WIRE).sort()).toEqual([...onDisk.keys()].filter((name) => name.startsWith("reworked/")).sort());
  });

  it.each(Object.entries(WIRE))("parses %s strictly", (name, schema) => {
    const result = schema.safeParse(onDisk.get(name));
    expect(result.success ? [] : issuePaths(result.error)).toEqual([]);
  });
});

describe("contract: GET /health after the backend’s key-pool rework", () => {
  it("parses the reworked backend’s answer (live_keys, no per-key map, clerk_keys) in the app’s schema and the demo’s", () => {
    expect(healthResponseSchema.parse(reworkedHealth).api_pool).toEqual({ total_keys: 117, live_keys: 117, cache_entries: 3, cache_stale_seconds: 120 });
    expect(rawHealth.parse(reworkedHealth)).toEqual(reworkedHealth);
  });

  it("still refuses a live_keys that is not a whole count, and Clerk keys without their loaded flag", () => {
    const broken = { ...reworkedHealth, api_pool: { ...reworkedHealth.api_pool, live_keys: 1.5 } };
    expect(healthResponseSchema.safeParse(broken).success).toBe(false);
    expect(rawHealth.safeParse(broken).success).toBe(false);
    expect(rawHealth.safeParse({ ...reworkedHealth, clerk_keys: { last_refresh: null, last_error: null } }).success).toBe(false);
  });
});

/**
 * The three nulls that broke State 3 of the rehearsal, and the turn status it ignored, read the way
 * the app reads them, from the real bodies. These would have failed before the fix.
 */
describe("contract: the reworked backend’s answers as the app reads them (rehearsal, 2026-11-27)", () => {
  it("reads a schedule whose credit total is null as unknown credits, never 0", () => {
    const [schedule] = schedulesResponseSchema.parse(reworkedSchedules).map(normalizeSchedule);
    expect(schedule).toMatchObject({ id: 32, totalCredits: null });
    expect(schedule?.entries.map((entry) => entry.section.code)).toEqual(["LEC 001"]);
  });

  it("reads live seats whose waitlist fields are null", () => {
    const seats = seatsResponseSchema.parse(reworkedSeats);
    expect(seats.source).toBe("live");
    expect(seats.sections).toHaveLength(9);
    expect(seats.sections.every((seat) => seat.waitlist === null && seat.waitlist_capacity === null)).toBe(true);
  });

  it("reads applied changes whose error and code are null as applied, with neither set", () => {
    const parsed = applyChangesResponseSchema.parse(reworkedApply);
    expect(parsed.applied).toEqual([
      { action: "add", course_id: "CS 341", success: true, error: undefined, code: undefined },
      { action: "add", course_id: "CS 341", success: true, error: undefined, code: undefined },
    ]);
    const proposals = [buildProposal({ section_id: 5891 }), buildProposal({ section_id: 5997, section_code: "TUT 101" })].map((raw) => normalizeProposal(raw));
    expect(matchApplyResults(proposals, parsed.applied).map((result) => result.outcome)).toEqual(["applied", "applied"]);
    expect(normalizeSchedule(parsed.schedule).totalCredits).toBeNull();
  });

  it("reads a chat turn that failed as unanswered, and its stored messages as a failed turn", () => {
    expect(normalizeChatReply(chatResponseSchema.parse(reworkedChat))).toEqual({ kind: "unanswered", threadId: 106, messageId: 470, reason: "error" });
    expect(normalizeThread(threadDetailSchema.parse(reworkedThread)).messages.map((message) => [message.role, message.outcome])).toEqual([
      ["user", "error"],
      ["assistant", "error"],
    ]);
  });

  it("reads a Schedule AI turn that failed as unanswered, never as an answer, and its stored messages as a failed turn", () => {
    expect(normalizeScheduleAiReply(aiAssistResponseSchema.parse(reworkedAiAssist))).toEqual({ kind: "unanswered", threadId: 107, reason: "error" });
    expect(normalizeScheduleAiConversation(scheduleAiMessagesSchema.parse(reworkedAiMessages)).messages.map((message) => message.outcome)).toEqual(["error", "error"]);
  });

  it("reads the alert refusal for an account with no address as a coded body with the server’s sentence", () => {
    const { detail } = errorBodySchema.parse(reworkedNoEmail);
    expect(detail).toMatchObject({ error: "no_email_address", message: expect.stringContaining("Sign out and sign in again") as unknown });
  });
});

describe("contract: the fixtures against the schemas", () => {
  it("maps every fixture file, and only files that exist", () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([...onDisk.keys()].sort());
  });

  it.each(Object.entries(FIXTURES).filter(([, mapping]) => mapping.kind === "area"))(
    "maps every example in %s",
    (name, mapping) => {
      const value = onDisk.get(name);
      expect(typeof value === "object" && value !== null).toBe(true);
      expect(Object.keys(mapping.kind === "area" ? mapping.entries : {}).sort()).toEqual(Object.keys(value ?? {}).sort());
    },
  );

  it.each(ALL_ENTRIES.filter((entry) => "parsesWith" in entry.expect).map((entry) => [entry.label, entry] as const))(
    "%s parses",
    (_label, { value, expect: expectation }) => {
      if (!("parsesWith" in expectation)) throw new Error("Not a response");
      const result = expectation.parsesWith.safeParse(value);
      expect(result.success ? [] : issuePaths(result.error)).toEqual([]);
    },
  );
});
