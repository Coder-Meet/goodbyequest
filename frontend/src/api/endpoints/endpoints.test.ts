import { describe, expect, it } from "vitest";
import type { ApiClient, RequestOptions } from "../client";
import { chatResponseSchema, fileUploadResponseSchema, threadDetailSchema, threadSummariesSchema, threadSummarySchema } from "../schemas/chat";
import { deletedResponseSchema } from "../schemas/common";
import {
  courseDetailResponseSchema,
  courseSearchResultSchema,
  sectionsListResponseSchema,
  seatsResponseSchema,
} from "../schemas/courses";
import { professorDetailResponseSchema } from "../schemas/professors";
import {
  aiAssistResponseSchema,
  applyChangesResponseSchema,
  scheduleAiMessagesSchema,
  scheduleAiThreadsSchema,
  scheduleCourseAddResponseSchema,
  scheduleResponseSchema,
  schedulesResponseSchema,
} from "../schemas/schedules";
import { termsResponseSchema } from "../schemas/terms";
import { usageSummarySchema } from "../schemas/usage";
import { notifyToggleResponseSchema, watchlistAddResponseSchema, watchlistResponseSchema } from "../schemas/watchlist";
import * as chat from "./chat";
import * as courses from "./courses";
import * as professors from "./professors";
import * as schedules from "./schedules";
import * as terms from "./terms";
import * as watchlist from "./watchlist";

type Recorded = RequestOptions<unknown>;

/** A client that records what it is asked to send and sends nothing. */
function recordingClient() {
  const requests: Recorded[] = [];
  const api: ApiClient = {
    request: (options) => {
      requests.push(options);
      return Promise.reject(new Error("recorded, not sent"));
    },
  };
  return { api, requests };
}

const signal = new AbortController().signal;
const file = new File(["%PDF"], "plan.pdf", { type: "application/pdf" });
const change = {
  action: "add" as const,
  course_id: "CS 341",
  section_id: 5891,
  old_section_id: null,
  section_code: "3",
  professor: null,
  day_pattern: "TTh",
  start_time: "13:00",
  end_time: "14:20",
  location: null,
  seats_current: 57,
  seats_capacity: 90,
};
const addBody = { ...change, section_id: 5891, course_id: "CS 341" };

/** Every backend route the app can call, with exactly what it sends (api-contract.md 2 and 3). */
const ROUTES: [name: string, call: (api: ApiClient) => Promise<unknown>, expected: Partial<Recorded>][] = [
  ["terms.getTerms", (api) => terms.getTerms(api, signal), { path: "/api/terms", schema: termsResponseSchema, auth: "optional", signal }],
  ["terms.selectTerm", (api) => terms.selectTerm(api, "1271"), { method: "POST", path: "/api/terms/select", body: { term_code: "1271" }, schema: termsResponseSchema }],
  [
    "courses.searchCourses",
    (api) => courses.searchCourses(api, { q: "cs", term: "1271", limit: 30, offset: 30 }, signal),
    { path: "/api/courses/search", query: { q: "cs", term: "1271", limit: 30, offset: 30 }, schema: courseSearchResultSchema, auth: "none", signal },
  ],
  [
    "courses.getCourseDetail",
    (api) => courses.getCourseDetail(api, "CS 341", "1271", signal),
    { path: "/api/courses/CS%20341/detail", query: { term: "1271" }, schema: courseDetailResponseSchema, timeout: "live", auth: "none", signal },
  ],
  [
    "courses.getCourseSections",
    (api) => courses.getCourseSections(api, "CS 341", "1271"),
    { path: "/api/courses/CS%20341/sections", query: { term: "1271" }, schema: sectionsListResponseSchema, timeout: "live", auth: "none" },
  ],
  [
    "courses.getCourseSeats",
    (api) => courses.getCourseSeats(api, "CS 341", "1271"),
    { path: "/api/courses/CS%20341/seats", query: { term: "1271" }, schema: seatsResponseSchema, timeout: "live", auth: "none" },
  ],
  ["professors.getProfessor", (api) => professors.getProfessor(api, 7243), { path: "/api/professors/7243", schema: professorDetailResponseSchema, auth: "none" }],
  ["schedules.listSchedules", (api) => schedules.listSchedules(api, "1271"), { path: "/api/schedules", query: { term: "1271" }, schema: schedulesResponseSchema }],
  ["schedules.getSchedule", (api) => schedules.getSchedule(api, 412), { path: "/api/schedules/412", schema: scheduleResponseSchema }],
  ["schedules.createSchedule", (api) => schedules.createSchedule(api, { name: "Plan A", term: "1271" }), { method: "POST", path: "/api/schedules", body: { name: "Plan A", term: "1271" }, schema: scheduleResponseSchema }],
  ["schedules.renameSchedule", (api) => schedules.renameSchedule(api, 412, "Plan B"), { method: "PATCH", path: "/api/schedules/412", body: { name: "Plan B" }, schema: scheduleResponseSchema }],
  ["schedules.deleteSchedule", (api) => schedules.deleteSchedule(api, 412), { method: "DELETE", path: "/api/schedules/412", schema: deletedResponseSchema }],
  ["schedules.addScheduleSection", (api) => schedules.addScheduleSection(api, 412, addBody), { method: "POST", path: "/api/schedules/412/courses", body: addBody, schema: scheduleCourseAddResponseSchema }],
  ["schedules.removeScheduleSection", (api) => schedules.removeScheduleSection(api, 412, 5607), { method: "DELETE", path: "/api/schedules/412/courses/5607", schema: deletedResponseSchema }],
  ["schedules.applyScheduleChanges", (api) => schedules.applyScheduleChanges(api, 412, [change]), { method: "POST", path: "/api/schedules/412/apply-changes", body: { changes: [change] }, schema: applyChangesResponseSchema }],
  ["schedules.listScheduleAiThreads", (api) => schedules.listScheduleAiThreads(api, 412), { path: "/api/schedules/412/ai-threads", schema: scheduleAiThreadsSchema }],
  ["schedules.getScheduleAiMessages", (api) => schedules.getScheduleAiMessages(api, 412, 9310), { path: "/api/schedules/412/ai-threads/9310/messages", schema: scheduleAiMessagesSchema }],
  [
    "schedules.sendScheduleAiMessage",
    (api) => schedules.sendScheduleAiMessage(api, 412, { message: "Hi", schedule_names: ["Plan A"], attachments: [] }),
    { method: "POST", path: "/api/schedules/412/ai-assist", body: { message: "Hi", schedule_names: ["Plan A"], attachments: [] }, schema: aiAssistResponseSchema, timeout: "ai" },
  ],
  ["chat.listChatThreads", (api) => chat.listChatThreads(api), { path: "/api/chat/threads", query: { thread_type: "chat" }, schema: threadSummariesSchema }],
  ["chat.createChatThread", (api) => chat.createChatThread(api, "Is CS 341 hard?"), { method: "POST", path: "/api/chat/threads", body: { title: "Is CS 341 hard?" }, schema: threadSummarySchema }],
  ["chat.getChatThread", (api) => chat.getChatThread(api, 9301), { path: "/api/chat/threads/9301", schema: threadDetailSchema }],
  ["chat.deleteThread", (api) => chat.deleteThread(api, 9301), { method: "DELETE", path: "/api/chat/threads/9301", schema: deletedResponseSchema }],
  [
    "chat.sendChatMessage",
    (api) => chat.sendChatMessage(api, { message: "Hi", thread_id: 9301, attachments: [] }),
    { method: "POST", path: "/api/chat/message", body: { message: "Hi", thread_id: 9301, attachments: [] }, schema: chatResponseSchema, timeout: "ai" },
  ],
  ["chat.uploadChatFile", (api) => chat.uploadChatFile(api, file), { method: "POST", path: "/api/chat/upload", schema: fileUploadResponseSchema, timeout: "upload" }],
  ["chat.getUsage", (api) => chat.getUsage(api), { path: "/api/chat/usage", schema: usageSummarySchema }],
  ["watchlist.listWatchlist", (api) => watchlist.listWatchlist(api, "1271"), { path: "/api/watchlist", query: { term: "1271" }, schema: watchlistResponseSchema }],
  [
    "watchlist.addToWatchlist",
    (api) => watchlist.addToWatchlist(api, { section_id: 6073, course_id: "CS 479", term_code: "1271" }),
    { method: "POST", path: "/api/watchlist", body: { section_id: 6073, course_id: "CS 479", term_code: "1271" }, schema: watchlistAddResponseSchema },
  ],
  ["watchlist.removeFromWatchlist", (api) => watchlist.removeFromWatchlist(api, 233), { method: "DELETE", path: "/api/watchlist/233", schema: deletedResponseSchema }],
  ["watchlist.setWatchlistNotify", (api) => watchlist.setWatchlistNotify(api, 233, true), { method: "POST", path: "/api/watchlist/233/notify", body: { enabled: true }, schema: notifyToggleResponseSchema }],
];

describe("endpoint functions", () => {
  it("cover every endpoint module export, one function per backend route", () => {
    const exported = Object.entries({ chat, courses, professors, schedules, terms, watchlist }).flatMap(([module, exports]) =>
      Object.entries(exports)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => `${module}.${name}`),
    );
    expect(ROUTES.map(([name]) => name).sort()).toEqual(exported.sort());
  });

  it.each(ROUTES)("%s sends what the backend expects", async (_name, call, expected) => {
    const { api, requests } = recordingClient();
    await call(api).catch(() => undefined);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request).toMatchObject(expected);
    // Only reads may be public; everything that writes or is personal carries the token.
    if (request?.auth === "none") expect(request.method ?? "GET").toBe("GET");
  });

  it("sends an upload as multipart form data with the file in the 'file' field", async () => {
    const { api, requests } = recordingClient();
    await chat.uploadChatFile(api, file).catch(() => undefined);
    const body = requests[0]?.body;
    expect(body).toBeInstanceOf(FormData);
    expect(body instanceof FormData ? body.get("file") : null).toBeInstanceOf(File);
  });
});
