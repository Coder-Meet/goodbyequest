import { z } from "zod";

/**
 * The backend's raw response shapes, as api-contract.md describes them, and strict: an extra key,
 * a missing key or a wrong format fails. Where the reworked backend (rehearsed 2026-11-27) answers
 * differently from the live one, they follow the reworked one: a turn's `status`, null credit
 * totals and waitlists, null `error` and `code` on an applied change, `clerk_keys` in /health.
 * Keys only the reworked backend adds (the term and freshness `status` of the course answers, a
 * section's `term`, `section_number` and `meetings`) are optional, so the live captures the
 * catalogue is built from still parse; the mock backend sends them. Every response the rehearsal
 * captured from the reworked backend parses (`contract.test.ts`). The mock backend types its data
 * with these, the seed parses every fixture it loads with them, and the handler tests check every
 * response body against them. They describe the wire, quirks included, so the app's own schemas
 * (src/api/, lenient and normalising) are not a substitute.
 */

/**
 * Python's `str(datetime)`: a space separator, microseconds unless they are zero, an offset only
 * sometimes. Review dates are stored text and can carry fewer fractional digits (a real capture
 * has "2026-02-05 16:05:56.90111"), so one to six digits are accepted.
 */
const pyDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?(\+00:00)?$/);
/** Python's `datetime.isoformat()` on an aware UTC value. */
const pyIsoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{6})?\+00:00$/);
const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
/** Schedule rows keep whatever the adding endpoint wrote: `HH:MM:SS` or `HH:MM` (mismatch B6). */
const hhmmOrSeconds = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const int = z.number().int();
const count = int.nonnegative();
/** UW Flow ratings, converted by the backend to a 5-point scale with one decimal. */
const fivePoint = z.number().min(0).max(5);
/** Review scores are stored 0 to 4 (mismatch A7). */
const zeroToFour = int.min(0).max(4);

/** One weekly pattern or one-off session of a class (the reworked backend's `MeetingResponse`). */
const rawMeeting = z
  .object({
    day_pattern: z.string().nullable(),
    start_time: hhmm.nullable(),
    end_time: hhmm.nullable(),
    date_start: ymd.nullable(),
    date_end: ymd.nullable(),
    location: z.string().nullable(),
  })
  .strict();

/** How fresh the reworked backend's section data is (`SectionsStatus`). */
const sectionsStatus = z.enum(["current", "stale", "read_only"]);

export const rawSection = z
  .object({
    id: int,
    course_id: z.string(),
    section_code: z.string().nullable(),
    component: z.string().nullable(),
    professor: z.string().nullable(),
    day_pattern: z.string().nullable(),
    start_time: hhmm.nullable(),
    end_time: hhmm.nullable(),
    location: z.string().nullable(),
    seats_current: count,
    seats_capacity: count,
    is_closed: z.boolean(),
    building: z.string().nullable(),
    building_name: z.string().nullable(),
    date_start: ymd.nullable(),
    date_end: ymd.nullable(),
    /** The reworked backend's: the section's term, its number (81 for "OLN 081") and its meetings. */
    term: z.string().nullable().optional(),
    section_number: int.nullable().optional(),
    meetings: z.array(rawMeeting).nullable().optional(),
  })
  .strict();

export const rawCourse = z
  .object({
    course_id: z.string(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    credits: z.number().nullable(),
    faculty: z.string().nullable(),
    prerequisites: z.string().nullable(),
    antirequisites: z.string().nullable(),
    corequisites: z.string().nullable(),
    breadth_category: z.string().nullable(),
    rating_liked: fivePoint.nullable(),
    rating_easy: fivePoint.nullable(),
    rating_useful: fivePoint.nullable(),
    review_count: count,
    sections: z.array(rawSection),
  })
  .strict();

export const rawSearchResult = z.object({ results: z.array(rawCourse), total: count }).strict();

export const rawSuggestion = z
  .object({
    course_id: z.string(),
    title: z.string().nullable(),
    faculty: z.string().nullable(),
    credits: z.number().nullable(),
  })
  .strict();

export const rawSectionsList = z
  .object({
    sections: z.array(rawSection),
    data_age_seconds: z.number().nonnegative().nullable(),
    last_refreshed: pyIsoDateTime.nullable(),
    /** The reworked backend's: the term answered for, and how fresh its rows are. */
    term: z.string().nullable().optional(),
    status: sectionsStatus.nullable().optional(),
  })
  .strict();

export const rawSeatInfo = z
  .object({
    class_number: int,
    enrolled: count,
    capacity: count,
    // The reworked backend always sends null (UW publishes no waitlist numbers); the live one's captures say 0.
    waitlist: count.nullable(),
    waitlist_capacity: count.nullable(),
    is_closed: z.boolean(),
  })
  .strict();

export const rawSeats = z
  .object({
    course_id: z.string(),
    sections: z.array(rawSeatInfo),
    source: z.enum(["live", "db"]),
    data_age_seconds: z.number().nonnegative().nullable(),
    last_refreshed: pyIsoDateTime.nullable(),
    term: z.string().nullable().optional(),
    status: sectionsStatus.nullable().optional(),
  })
  .strict();

export const rawCourseProfessor = z
  .object({
    id: int,
    name: z.string(),
    rating_liked: fivePoint.nullable(),
    rating_clear: fivePoint.nullable(),
    rating_engaging: fivePoint.nullable(),
    uwflow_count: count,
    rmp_rating: fivePoint.nullable(),
    rmp_difficulty: fivePoint.nullable(),
    /** A percent; -1 means unknown (mismatch A6). */
    rmp_would_take_again: z.number().min(-1).max(100).nullable(),
    courses: z.array(z.string()),
  })
  .strict();

export const rawReview = z
  .object({
    id: int,
    professor_name: z.string().nullable(),
    course_comment: z.string().nullable(),
    prof_comment: z.string().nullable(),
    course_easy: zeroToFour.nullable(),
    course_useful: zeroToFour.nullable(),
    liked: z.union([z.literal(0), z.literal(1)]).nullable(),
    prof_clear: zeroToFour.nullable(),
    prof_engaging: zeroToFour.nullable(),
    created_at: pyDateTime.nullable(),
  })
  .strict();

export const rawCourseDetail = z
  .object({
    /** `course.sections` is always empty here; the sections are top-level (mismatch A11). */
    course: rawCourse.extend({ sections: z.array(rawSection).length(0) }),
    professors: z.array(rawCourseProfessor),
    reviews: z.array(rawReview),
    related_courses: z.array(rawCourse),
    sections: z.array(rawSection),
    term: z.string().nullable().optional(),
    sections_status: sectionsStatus.nullable().optional(),
  })
  .strict();

export const rawProfReview = z
  .object({
    id: int,
    course_id: z.string(),
    course_comment: z.string().nullable(),
    prof_comment: z.string().nullable(),
    liked: z.union([z.literal(0), z.literal(1)]).nullable(),
    prof_clear: zeroToFour.nullable(),
    prof_engaging: zeroToFour.nullable(),
    created_at: pyDateTime.nullable(),
  })
  .strict();

export const rawProfessorDetail = z
  .object({
    id: int,
    name: z.string(),
    picture_url: z.string().nullable(),
    rating_liked: fivePoint.nullable(),
    rating_clear: fivePoint.nullable(),
    rating_engaging: fivePoint.nullable(),
    uwflow_count: count,
    rmp_rating: fivePoint.nullable(),
    rmp_difficulty: fivePoint.nullable(),
    rmp_would_take_again: z.number().min(-1).max(100).nullable(),
    rmp_num_ratings: count.nullable(),
    rmp_department: z.string().nullable(),
    courses: z.array(z.object({ course_id: z.string(), title: z.string().nullable() }).strict()),
    reviews: z.array(rawProfReview),
  })
  .strict();

export const rawTermInfo = z
  .object({ term_code: z.string(), label: z.string(), is_default: z.boolean(), is_active: z.boolean() })
  .strict();

export const rawTerms = z.object({ terms: z.array(rawTermInfo), current_term: z.string() }).strict();

export const rawHealth = z
  .object({
    status: z.enum(["ok", "degraded"]),
    agent_ready: z.boolean(),
    db_connected: z.boolean(),
    api_pool: z
      .object({
        total_keys: count,
        cache_entries: count,
        cache_stale_seconds: count,
        // The backend's rework replaces the per-key map with a count of keys still in use; both shapes parse.
        keys: z.record(z.string(), z.object({ calls_last_60s: count, remaining: count }).strict()).optional(),
        live_keys: count.optional(),
      })
      .strict(),
    /** The reworked backend's Clerk signing keys (`jwks_status`); the live one's capture has none. */
    clerk_keys: z.object({ loaded: z.boolean(), last_refresh: pyIsoDateTime.nullable(), last_error: z.string().nullable() }).strict().optional(),
  })
  .strict();

export const rawPing = z.object({ pong: z.literal(true) }).strict();

export const rawProfile = z
  .object({
    user_id: int,
    clerk_id: z.string().nullable(),
    /** Null for an account whose token has never carried an address (the reworked backend stores no stand-in). */
    email: z.string().nullable(),
    name: z.string().nullable(),
    avatar_url: z.string().nullable(),
    program: z.string().nullable(),
    year: int.nullable(),
    subscription_tier: z.string(),
    selected_term: z.string().nullable(),
  })
  .strict();

export const rawToolCall = z
  .object({ tool_name: z.string(), status: z.string(), snippet: z.string().nullable() })
  .strict();

export const rawReferencedCourse = z
  .object({
    course_id: z.string(),
    title: z.string().nullable(),
    credits: z.number().nullable(),
    faculty: z.string().nullable(),
    breadth_category: z.string().nullable(),
    rating_liked: fivePoint.nullable(),
    rating_easy: fivePoint.nullable(),
    rating_useful: fivePoint.nullable(),
    review_count: count,
  })
  .strict();

/** A schedule change the AI proposed. Every key is always present; `action` is whatever the model wrote. */
export const rawProposal = z
  .object({
    action: z.string(),
    course_id: z.string(),
    course_title: z.string().nullable(),
    course_credits: z.number().nullable(),
    section_id: int.nullable(),
    section_code: z.string().nullable(),
    component: z.string().nullable(),
    professor: z.string().nullable(),
    day_pattern: z.string().nullable(),
    start_time: hhmm.nullable(),
    end_time: hhmm.nullable(),
    location: z.string().nullable(),
    seats_current: count,
    seats_capacity: count,
    old_section_id: int.nullable(),
    old_section_code: z.string().nullable(),
    old_professor: z.string().nullable(),
    old_day_pattern: z.string().nullable(),
    old_start_time: hhmm.nullable(),
    old_end_time: hhmm.nullable(),
    old_location: z.string().nullable(),
    reason: z.string().nullable(),
  })
  .strict();

/** How an AI turn ended, as the reworked backend stores it with both of the turn's messages. */
const turnStatus = z.enum(["ok", "timeout", "step_limit", "error"]);
/** Schedule AI's turns end only these ways. */
const assistantStatus = z.enum(["ok", "timeout", "error"]);

export const rawChatResponse = z
  .object({
    thread_id: count,
    message_id: count,
    ai_response: z.string(),
    /** "not_ready" is the warm-up reply, which stores nothing. */
    status: z.enum([...turnStatus.options, "not_ready"]),
    /** The term the agent answered about; null in the warm-up reply. */
    term: z.string().nullable(),
    tool_calls: z.array(rawToolCall),
    referenced_courses: z.array(rawReferencedCourse),
    schedule_proposals: z.array(rawProposal),
    model: z.string(),
    is_locked: z.boolean(),
    /** -1 in the warm-up reply. */
    messages_remaining: int.min(-1),
  })
  .strict();

const threadType = z.enum(["chat", "schedule_ai"]);

export const rawThreadSummary = z
  .object({
    id: int,
    title: z.string().nullable(),
    created_at: pyDateTime,
    message_count: count,
    is_locked: z.boolean(),
    thread_type: threadType,
  })
  .strict();

const rawThreadMessage = z
  .object({
    id: int,
    role: z.enum(["user", "assistant"]),
    content: z.string(),
    tool_calls: z.array(rawToolCall),
    created_at: pyDateTime,
    status: turnStatus,
  })
  .strict();

export const rawThreadDetail = z
  .object({
    id: int,
    title: z.string().nullable(),
    messages: z.array(rawThreadMessage),
    is_locked: z.boolean(),
    thread_type: threadType,
    messages_remaining: count,
  })
  .strict();

export const rawUpload = z
  .object({
    file_id: z.string().regex(/^[0-9a-f]{12}_[a-z]+$/),
    filename: z.string(),
    file_type: z.enum(["pdf", "image"]),
    context: z.string(),
  })
  .strict();

export const rawUsage = z
  .object({
    total_spend_usd: z.number().nonnegative(),
    spend_limit_usd: z.number(),
    spend_remaining_usd: z.number().nonnegative(),
    total_input_tokens: count,
    total_output_tokens: count,
    total_queries: count,
    chat_threads_used: count,
    chat_threads_limit: count,
    schedule_threads_used: count,
    schedule_threads_limit: count,
    messages_per_thread_limit: count,
    messages_per_schedule_limit: count,
    chat_messages_used: count,
    chat_messages_limit: count,
    schedule_messages_used: count,
    schedule_messages_limit: count,
  })
  .strict();

export const rawScheduleSection = z
  .object({
    schedule_course_id: int,
    section_id: int,
    course_id: z.string(),
    course_title: z.string().nullable(),
    course_credits: z.number().nullable(),
    section_code: z.string().nullable(),
    professor: z.string().nullable(),
    day_pattern: z.string().nullable(),
    start_time: hhmmOrSeconds.nullable(),
    end_time: hhmmOrSeconds.nullable(),
    location: z.string().nullable(),
    seats_current: count,
    seats_capacity: count,
    date_start: ymd.nullable(),
    date_end: ymd.nullable(),
  })
  .strict();

export const rawCommute = z
  .object({
    from_course: z.string().nullable(),
    to_course: z.string().nullable(),
    from_bldg: z.string().nullable(),
    from_bldg_name: z.string().nullable(),
    to_bldg: z.string().nullable(),
    to_bldg_name: z.string().nullable(),
    minutes: z.number().nullable(),
    gap_minutes: int,
    day: z.enum(["Mon", "Tue", "Wed", "Thu", "Fri"]),
    warning: z.boolean(),
  })
  .strict();

export const rawSchedule = z
  .object({
    id: int,
    name: z.string(),
    term: z.string().nullable(),
    courses: z.array(rawScheduleSection),
    /** Each course once; null when any course's credits are unknown (every course today), 0 when empty. */
    total_credits: z.number().nonnegative().nullable(),
    conflicts: z.array(z.string()),
    warnings: z.array(z.string()),
    commutes: z.array(rawCommute),
  })
  .strict();

export const rawAddCourse = z.object({ added: z.literal(true), warnings: z.array(z.string()) }).strict();
export const rawAdded = z.object({ added: z.literal(true) }).strict();
export const rawDeleted = z.object({ deleted: z.literal(true) }).strict();

export const rawAiThreadSummary = z
  .object({
    id: int,
    title: z.string().nullable(),
    schedule_id: int.nullable(),
    schedule_name: z.string().nullable(),
    created_at: pyDateTime,
    message_count: count,
    is_locked: z.boolean(),
  })
  .strict();

export const rawAiMessages = z
  .object({
    thread_id: int,
    title: z.string().nullable(),
    is_locked: z.boolean(),
    messages_remaining: count,
    messages: z.array(
      z
        .object({ id: int, role: z.enum(["user", "assistant"]), content: z.string(), created_at: pyDateTime, status: assistantStatus })
        .strict(),
    ),
  })
  .strict();

const rawAiAction = z
  .object({ type: z.string(), course_id: z.string().nullable(), section_id: int.nullable(), detail: z.string() })
  .strict();

export const rawAiAssist = z
  .object({
    response: z.string(),
    status: assistantStatus,
    actions: z.array(rawAiAction),
    proposed_changes: z.array(rawProposal),
    target_schedule_id: int.nullable(),
    target_schedule_name: z.string().nullable(),
    schedule: rawSchedule.nullable(),
    thread_id: int.nullable(),
    is_locked: z.boolean(),
    messages_remaining: int.min(-1),
  })
  .strict();

export const rawApplyResult = z
  .object({
    applied: z.array(
      z
        .object({
          action: z.string(),
          course_id: z.string(),
          success: z.boolean(),
          /** A short sentence when `success` is false; null when it is true (the reworked backend's `response_model`). */
          error: z.string().max(100).nullable(),
          /** Why, as a code ("term_mismatch", "not_saved"), when `success` is false; null when it is true. */
          code: z.string().nullable(),
        })
        .strict(),
    ),
    schedule: rawSchedule,
  })
  .strict();

export const rawWatchlistItem = z
  .object({
    id: int,
    section_id: int,
    course_id: z.string(),
    course_title: z.string().nullable(),
    section_code: z.string().nullable(),
    professor: z.string().nullable(),
    day_pattern: z.string().nullable(),
    start_time: hhmm.nullable(),
    end_time: hhmm.nullable(),
    location: z.string().nullable(),
    seats_current: count,
    seats_capacity: count,
    /** The reworked backend's "unknown": the section has no current data for the term (never synced, or UW no longer lists it). */
    status: z.enum(["available", "low", "full", "unknown"]),
    notify_enabled: z.boolean(),
    last_notified_at: pyDateTime.nullable(),
  })
  .strict();

export const rawNotifyToggle = z.object({ id: int, notify_enabled: z.boolean() }).strict();

/** `{"detail": "..."}`: 404, 409, most 400, the watchlist 429 and every 401. */
export const rawStringError = z.object({ detail: z.string() }).strict();

/** `{"detail": {error, message, ...}}`: the AI limits (429) and `term_mismatch` (400). Extra keys vary by code. */
export const rawObjectError = z
  .object({ detail: z.object({ error: z.string(), message: z.string() }).passthrough() })
  .strict();

/** FastAPI's 422 body (Pydantic v2). */
export const rawValidationError = z
  .object({
    detail: z.array(
      z
        .object({
          type: z.string(),
          loc: z.array(z.union([z.string(), int])),
          msg: z.string(),
          input: z.unknown(),
          ctx: z.record(z.string(), z.unknown()).optional(),
        })
        .strict(),
    ),
  })
  .strict();

export type RawSection = z.infer<typeof rawSection>;
export type RawCourse = z.infer<typeof rawCourse>;
export type RawSearchResult = z.infer<typeof rawSearchResult>;
export type RawSeatInfo = z.infer<typeof rawSeatInfo>;
export type RawCourseProfessor = z.infer<typeof rawCourseProfessor>;
export type RawReview = z.infer<typeof rawReview>;
export type RawProfReview = z.infer<typeof rawProfReview>;
export type RawProfessorDetail = z.infer<typeof rawProfessorDetail>;
export type RawTermInfo = z.infer<typeof rawTermInfo>;
export type RawToolCall = z.infer<typeof rawToolCall>;
export type RawReferencedCourse = z.infer<typeof rawReferencedCourse>;
export type RawProposal = z.infer<typeof rawProposal>;
export type RawChatResponse = z.infer<typeof rawChatResponse>;
export type RawTurnStatus = z.infer<typeof turnStatus>;
export type RawThreadSummary = z.infer<typeof rawThreadSummary>;
export type RawThreadDetail = z.infer<typeof rawThreadDetail>;
export type RawUsage = z.infer<typeof rawUsage>;
export type RawScheduleSection = z.infer<typeof rawScheduleSection>;
export type RawCommute = z.infer<typeof rawCommute>;
export type RawSchedule = z.infer<typeof rawSchedule>;
export type RawAiThreadSummary = z.infer<typeof rawAiThreadSummary>;
export type RawAiAssist = z.infer<typeof rawAiAssist>;
export type RawWatchlistItem = z.infer<typeof rawWatchlistItem>;
export type RawUpload = z.infer<typeof rawUpload>;
export type RawProfile = z.infer<typeof rawProfile>;
export type RawValidationIssue = z.infer<typeof rawValidationError>["detail"][number];
