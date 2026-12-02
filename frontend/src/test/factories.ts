import { HttpResponse } from "msw";
import type {
  RawAiThreadSummary,
  RawChatResponse,
  RawCourse,
  RawProposal,
  RawSchedule,
  RawScheduleSection,
  RawSection,
  RawThreadDetail,
  RawThreadSummary,
  RawUsage,
  RawValidationIssue,
  RawWatchlistItem,
} from "@/demo/contract";
import { internalServerError } from "@/demo/handlers/http";

/**
 * Raw backend bodies for tests that override a response with `server.use(...)`. Each builder
 * starts from a real-looking value (CS 341 as production returned it for term 1271: numeric
 * section codes, "TBA", "UW U") and takes overrides. The shapes are the wire shapes from
 * api-contract.md, quirks included, so the app's parsing is what gets tested.
 */

export function buildSection(overrides: Partial<RawSection> = {}): RawSection {
  return {
    id: 5607,
    course_id: "CS 341",
    section_code: "1",
    component: "1",
    professor: "TBA",
    day_pattern: "TTh",
    start_time: "10:00",
    end_time: "11:20",
    location: "UW U",
    seats_current: 73,
    seats_capacity: 90,
    is_closed: false,
    building: null,
    building_name: null,
    date_start: null,
    date_end: null,
    ...overrides,
  };
}

export function buildCourse(overrides: Partial<RawCourse> = {}): RawCourse {
  return {
    course_id: "CS 341",
    title: "Algorithms",
    description: "The study of efficient algorithms and effective algorithm design techniques.",
    credits: null,
    faculty: "CS",
    prerequisites: "Prereq: CS 240 or 240E; One of CS 245, 245E, SE 212; MATH 239 or 249",
    antirequisites: null,
    corequisites: null,
    breadth_category: "Applied Science",
    rating_liked: 4.3,
    rating_easy: 2.6,
    rating_useful: 4.9,
    review_count: 737,
    sections: [],
    ...overrides,
  };
}

export function buildScheduleSection(overrides: Partial<RawScheduleSection> = {}): RawScheduleSection {
  return {
    schedule_course_id: 5311,
    section_id: 5607,
    course_id: "CS 341",
    course_title: "Algorithms",
    course_credits: null,
    section_code: "1",
    professor: "TBA",
    day_pattern: "TTh",
    start_time: "10:00:00",
    end_time: "11:20:00",
    location: "UW U",
    seats_current: 73,
    seats_capacity: 90,
    date_start: null,
    date_end: null,
    ...overrides,
  };
}

export function buildSchedule(overrides: Partial<RawSchedule> = {}): RawSchedule {
  return {
    id: 412,
    name: "Plan A",
    term: "1271",
    courses: [buildScheduleSection()],
    // The reworked backend's answer while any course's credits are unknown (every course today).
    total_credits: null,
    conflicts: [],
    warnings: [],
    commutes: [],
    ...overrides,
  };
}

/** An "add" proposal. Every key is present, as the backend sends it; `professor` is null where sections say "TBA". */
export function buildProposal(overrides: Partial<RawProposal> = {}): RawProposal {
  return {
    action: "add",
    course_id: "CS 341",
    course_title: "Algorithms",
    course_credits: null,
    section_id: 5891,
    section_code: "3",
    component: null,
    professor: null,
    day_pattern: "TTh",
    start_time: "13:00",
    end_time: "14:20",
    location: "UW U",
    seats_current: 57,
    seats_capacity: 90,
    old_section_id: null,
    old_section_code: null,
    old_professor: null,
    old_day_pattern: null,
    old_start_time: null,
    old_end_time: null,
    old_location: null,
    reason: "Least full lecture section.",
    ...overrides,
  };
}

export function buildWatchlistItem(overrides: Partial<RawWatchlistItem> = {}): RawWatchlistItem {
  return {
    id: 228,
    section_id: 5607,
    course_id: "CS 341",
    course_title: "Algorithms",
    section_code: "1",
    professor: "TBA",
    day_pattern: "TTh",
    start_time: "10:00",
    end_time: "11:20",
    location: "UW U",
    seats_current: 73,
    seats_capacity: 90,
    status: "available",
    notify_enabled: false,
    last_notified_at: null,
    ...overrides,
  };
}

export function buildThreadSummary(overrides: Partial<RawThreadSummary> = {}): RawThreadSummary {
  return {
    id: 9301,
    title: "New Chat",
    created_at: "2026-11-18 01:12:44.207731+00:00",
    message_count: 2,
    is_locked: false,
    thread_type: "chat",
    ...overrides,
  };
}

export function buildThreadDetail(overrides: Partial<RawThreadDetail> = {}): RawThreadDetail {
  return {
    id: 9301,
    title: "New Chat",
    messages: [
      { id: 48310, role: "user", content: "What do I need before CS 479?", tool_calls: [], created_at: "2026-11-18 01:12:44.207731+00:00", status: "ok" },
      { id: 48311, role: "assistant", content: "You need **CS 341** or its equivalent.", tool_calls: [], created_at: "2026-11-18 01:12:53.019384+00:00", status: "ok" },
    ],
    is_locked: false,
    thread_type: "chat",
    messages_remaining: 14,
    ...overrides,
  };
}

export function buildChatResponse(overrides: Partial<RawChatResponse> = {}): RawChatResponse {
  return {
    thread_id: 9301,
    message_id: 48404,
    ai_response: "CS 341 has **4 lecture sections** with seats left.",
    status: "ok",
    term: "1271",
    tool_calls: [{ tool_name: "sql_quest_sections_for_course", status: "complete", snippet: "CS 341 (1271) — 9 sections" }],
    referenced_courses: [],
    schedule_proposals: [],
    model: "gemini-2.0-flash",
    is_locked: false,
    messages_remaining: 11,
    ...overrides,
  };
}

export function buildAiThreadSummary(overrides: Partial<RawAiThreadSummary> = {}): RawAiThreadSummary {
  return {
    id: 9310,
    title: "Schedule AI — Plan A",
    schedule_id: 412,
    schedule_name: "Plan A",
    created_at: "2026-11-18 22:40:15.731094+00:00",
    message_count: 2,
    is_locked: false,
    ...overrides,
  };
}

export function buildUsage(overrides: Partial<RawUsage> = {}): RawUsage {
  return {
    total_spend_usd: 0.0018,
    spend_limit_usd: 5,
    spend_remaining_usd: 4.9982,
    total_input_tokens: 58214,
    total_output_tokens: 3902,
    total_queries: 8,
    chat_threads_used: 3,
    chat_threads_limit: 30,
    schedule_threads_used: 1,
    schedule_threads_limit: 30,
    messages_per_thread_limit: 15,
    messages_per_schedule_limit: 20,
    chat_messages_used: 7,
    chat_messages_limit: 150,
    schedule_messages_used: 1,
    schedule_messages_limit: 250,
    ...overrides,
  };
}

/** Error responses in each shape the backend sends (api-contract.md, "Error envelope"). */
export const errorResponses = {
  /** `{"detail": "..."}`: 404, 409, most 400s, the watchlist limit and every 401. */
  detail: (status: number, detail: string, headers: Record<string, string> = {}) => HttpResponse.json({ detail }, { status, headers }),
  /** `{"detail": {error, message, ...}}`: the AI limits (429) and `term_mismatch` (400). */
  coded: (status: number, error: string, message: string, extra: Record<string, string | number> = {}) =>
    HttpResponse.json({ detail: { error, message, ...extra } }, { status }),
  /** FastAPI's 422. */
  validation: (issues: RawValidationIssue[]) => HttpResponse.json({ detail: issues }, { status: 422 }),
  /** An unhandled exception: plain text, not JSON. */
  internal: internalServerError,
  /**
   * The limiter production does not mount yet: the only 429 with a Retry-After header, which is
   * always the whole window (`rate_limit.py`), so one number sets both.
   */
  rateLimited: (windowSeconds = 60) =>
    HttpResponse.json(
      { detail: `Rate limit exceeded. Max 15 requests per ${windowSeconds}s for chat.` },
      { status: 429, headers: { "Retry-After": String(windowSeconds) } },
    ),
  /** No response at all: what `fetch` sees offline or when the connection drops. */
  network: () => HttpResponse.error(),
};
