import { z } from "zod";
import { optionalKey, turnStatusSchema } from "./common";

const scheduleSectionInfoSchema = z.object({
  /** Row id. Deleting takes `section_id`, not this. */
  schedule_course_id: z.number().int(),
  /** The Quest class number. */
  section_id: z.number().int(),
  course_id: z.string(),
  course_title: z.string().nullable(),
  course_credits: z.number().nullable(),
  section_code: z.string().nullable(),
  professor: z.string().nullable(),
  day_pattern: z.string().nullable(),
  /** "HH:MM:SS" or "HH:MM", depending on which endpoint added the row. */
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  location: z.string().nullable(),
  /** A snapshot from when the section was added; never refreshed. */
  seats_current: z.number().int(),
  seats_capacity: z.number().int(),
  date_start: z.string().nullable(),
  date_end: z.string().nullable(),
});

const commuteInfoSchema = z.object({
  from_course: z.string().nullable(),
  to_course: z.string().nullable(),
  from_bldg: z.string().nullable(),
  from_bldg_name: z.string().nullable(),
  to_bldg: z.string().nullable(),
  to_bldg_name: z.string().nullable(),
  /** Null when the walking time between the two buildings is unknown. */
  minutes: z.number().nullable(),
  gap_minutes: z.number(),
  /** "Mon" to "Fri". */
  day: z.string(),
  /** The walk is longer than the gap. */
  warning: z.boolean(),
});
export type ApiCommute = z.infer<typeof commuteInfoSchema>;

/** One schedule: body of POST, GET and PATCH on a schedule, and each item of GET /api/schedules. */
export const scheduleResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** A term code, not a label. */
  term: z.string().nullable(),
  courses: z.array(scheduleSectionInfoSchema),
  /** Each course counted once. Null when any course on it has no credits on record (every course today); 0 when it is empty. */
  total_credits: z.number().nullable(),
  conflicts: z.array(z.string()),
  warnings: z.array(z.string()),
  commutes: z.array(commuteInfoSchema),
});
export type ApiSchedule = z.infer<typeof scheduleResponseSchema>;

/** Body of GET /api/schedules. */
export const schedulesResponseSchema = z.array(scheduleResponseSchema);

/** Body of POST /api/schedules/{id}/courses. The schedule itself is not returned. */
export const scheduleCourseAddResponseSchema = z.object({
  added: z.boolean(),
  warnings: z.array(z.string()),
});

/**
 * A change the AI proposes, identical in chat and Schedule AI. `action` is whatever the model
 * wrote ("add", "remove", "swap", or a word of its own such as "replace"); the domain reads any
 * other word as an unsupported change, which degrades one row and keeps the word to name it.
 * The `component` field is left out: the contract marks it unreliable and nothing reads it.
 */
export const scheduleProposalSchema = z.object({
  action: z.string(),
  course_id: z.string(),
  course_title: z.string().nullable(),
  course_credits: z.number().nullable(),
  /** The class number. Null when the model left it out. */
  section_id: z.number().int().nullable(),
  section_code: z.string().nullable(),
  professor: z.string().nullable(),
  day_pattern: z.string().nullable(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  location: z.string().nullable(),
  seats_current: z.number().int(),
  seats_capacity: z.number().int(),
  /** Swap only; null for the other actions. */
  old_section_id: z.number().int().nullable(),
  old_section_code: z.string().nullable(),
  old_professor: z.string().nullable(),
  old_day_pattern: z.string().nullable(),
  old_start_time: z.string().nullable(),
  old_end_time: z.string().nullable(),
  old_location: z.string().nullable(),
  reason: z.string().nullable(),
});
export type ApiScheduleProposal = z.infer<typeof scheduleProposalSchema>;

/**
 * Body of POST /api/schedules/{id}/ai-assist. Two fields are left out on purpose: `actions`, a
 * legacy mirror of `proposed_changes`, and `schedule`, an unchanged copy of the schedule whose
 * warnings and commutes are always empty (putting it in a cache would hide real warnings).
 */
export const aiAssistResponseSchema = z.object({
  /** The answer, or for a turn that did not end "ok" the server's own apology. */
  response: z.string(),
  /** "ok", "timeout" or "error" (the backend sends no "step_limit" or "not_ready" here yet; read like chat's if it does). */
  status: turnStatusSchema,
  proposed_changes: z.array(scheduleProposalSchema),
  target_schedule_id: z.number().int().nullable(),
  target_schedule_name: z.string().nullable(),
  thread_id: z.number().int().nullable(),
  is_locked: z.boolean(),
  messages_remaining: z.number().int(),
});
export type ApiAiAssistResponse = z.infer<typeof aiAssistResponseSchema>;

const appliedChangeSchema = z.object({
  action: z.string(),
  course_id: z.string(),
  success: z.boolean(),
  /**
   * Only on a failed change: a sentence (since backend 5806acd; before, the exception text cut to
   * 100 characters). The reworked backend sends null on every applied change, the live one leaves
   * the key out; both read as absent.
   */
  error: optionalKey(z.string()),
  /** Only on a failed change, since backend 5806acd: why, as a code ("term_mismatch", "not_saved"). Null or absent otherwise. */
  code: optionalKey(z.string()),
});
export type ApiAppliedChange = z.infer<typeof appliedChangeSchema>;

/**
 * Body of POST /api/schedules/{id}/apply-changes. The status is 200 even when every change
 * failed, so success is read per item.
 */
export const applyChangesResponseSchema = z.object({
  applied: z.array(appliedChangeSchema),
  schedule: scheduleResponseSchema,
});

/** A Schedule AI thread: body of POST .../ai-threads and each item of GET .../ai-threads. */
export const scheduleAiThreadSummarySchema = z.object({
  id: z.number().int(),
  title: z.string().nullable(),
  schedule_id: z.number().int().nullable(),
  schedule_name: z.string().nullable(),
  created_at: z.string(),
  message_count: z.number().int(),
  is_locked: z.boolean(),
});
export type ApiScheduleAiThreadSummary = z.infer<typeof scheduleAiThreadSummarySchema>;

/** Body of GET /api/schedules/{id}/ai-threads. */
export const scheduleAiThreadsSchema = z.array(scheduleAiThreadSummarySchema);

const scheduleAiMessageSchema = z.object({
  id: z.number().int(),
  role: z.enum(["user", "assistant", "unknown"]).catch("unknown"),
  content: z.string(),
  created_at: z.string(),
  /** How the turn ended; the question and its reply carry the same status. */
  status: turnStatusSchema,
});

/** Body of GET /api/schedules/{id}/ai-threads/{threadId}/messages. No tool calls and no proposals. */
export const scheduleAiMessagesSchema = z.object({
  thread_id: z.number().int(),
  title: z.string().nullable(),
  is_locked: z.boolean(),
  messages_remaining: z.number().int(),
  messages: z.array(scheduleAiMessageSchema),
});
export type ApiScheduleAiMessages = z.infer<typeof scheduleAiMessagesSchema>;
