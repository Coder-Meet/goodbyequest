import { z } from "zod";
import { turnStatusSchema } from "./common";
import { scheduleProposalSchema } from "./schedules";

const toolCallSchema = z.object({
  /** Chosen by the model's tool set; unknown names must still render. */
  tool_name: z.string(),
  status: z.string(),
  snippet: z.string().nullable(),
});
export type ApiToolCall = z.infer<typeof toolCallSchema>;

const referencedCourseSchema = z.object({
  course_id: z.string(),
  title: z.string().nullable(),
  credits: z.number().nullable(),
  /** The subject code, despite the name. */
  faculty: z.string().nullable(),
  breadth_category: z.string().nullable(),
  rating_liked: z.number().nullable(),
  rating_easy: z.number().nullable(),
  rating_useful: z.number().nullable(),
  review_count: z.number().int(),
});
export type ApiReferencedCourse = z.infer<typeof referencedCourseSchema>;

/**
 * Body of POST /api/chat/message. Every turn answers 200, a failed one too: `status` says how it
 * ended. While the agent is still starting, the server answers `status: "not_ready"` with
 * `message_id: 0`, `model: "warming-up"` and `messages_remaining: -1`, and saves nothing.
 */
export const chatResponseSchema = z.object({
  thread_id: z.number().int(),
  /** The stored reply (0 when nothing was stored). */
  message_id: z.number().int(),
  /** The answer, or for a turn that did not end "ok" or "step_limit" the server's own sentence. */
  ai_response: z.string(),
  status: turnStatusSchema,
  tool_calls: z.array(toolCallSchema),
  referenced_courses: z.array(referencedCourseSchema),
  schedule_proposals: z.array(scheduleProposalSchema),
  model: z.string(),
  is_locked: z.boolean(),
  messages_remaining: z.number().int(),
});
export type ApiChatResponse = z.infer<typeof chatResponseSchema>;

const threadTypeSchema = z.enum(["chat", "schedule_ai", "unknown"]).catch("unknown");

/** A chat thread: body of POST /api/chat/threads and each item of GET /api/chat/threads. */
export const threadSummarySchema = z.object({
  id: z.number().int(),
  title: z.string().nullable(),
  created_at: z.string(),
  /** User and assistant messages together. */
  message_count: z.number().int(),
  is_locked: z.boolean(),
  thread_type: threadTypeSchema,
});
export type ApiThreadSummary = z.infer<typeof threadSummarySchema>;

/** Body of GET /api/chat/threads. */
export const threadSummariesSchema = z.array(threadSummarySchema);

const threadMessageSchema = z.object({
  id: z.number().int(),
  role: z.enum(["user", "assistant", "unknown"]).catch("unknown"),
  content: z.string(),
  tool_calls: z.array(toolCallSchema),
  created_at: z.string(),
  /** How the turn ended; the question and its reply carry the same status. */
  status: turnStatusSchema,
});
export type ApiThreadMessage = z.infer<typeof threadMessageSchema>;

/**
 * Body of GET /api/chat/threads/{id}. Referenced courses, proposals and attachments are not
 * returned: they exist only in the POST /api/chat/message response.
 */
export const threadDetailSchema = z.object({
  id: z.number().int(),
  title: z.string().nullable(),
  messages: z.array(threadMessageSchema),
  is_locked: z.boolean(),
  thread_type: threadTypeSchema,
  /** Always counted against the chat limit, even for a Schedule AI thread. */
  messages_remaining: z.number().int(),
});
export type ApiThreadDetail = z.infer<typeof threadDetailSchema>;

/** Body of POST /api/chat/upload. */
export const fileUploadResponseSchema = z.object({
  file_id: z.string(),
  filename: z.string(),
  file_type: z.enum(["pdf", "image", "unknown"]).catch("unknown"),
  /** PDF: extracted text. Image: the whole file as a data URL. Sent back with the next message. */
  context: z.string(),
});
export type ApiFileUploadResponse = z.infer<typeof fileUploadResponseSchema>;
