import type { ApiScheduleChangeRequest } from "@/domain/proposal";
import type { ApiScheduleCourseAddRequest } from "@/domain/schedule";
import type { ApiClient } from "../client";
import { deletedResponseSchema } from "../schemas/common";
import {
  aiAssistResponseSchema,
  applyChangesResponseSchema,
  scheduleAiMessagesSchema,
  scheduleAiThreadsSchema,
  scheduleCourseAddResponseSchema,
  scheduleResponseSchema,
  schedulesResponseSchema,
} from "../schemas/schedules";
import { evenIfUnreadable } from "../unreadable";
import { idSegment } from "./paths";

/*
 * Writes whose answer is only an acknowledgement say what was asked for when the server did the
 * work but its body cannot be read (`evenIfUnreadable`): a delete deleted, an add added.
 */

/** Always sends the term: without it the server falls back to the profile's saved term. */
export function listSchedules(api: ApiClient, termCode: string, signal?: AbortSignal) {
  return api.request({ path: "/api/schedules", query: { term: termCode }, schema: schedulesResponseSchema, signal });
}

/** One schedule, read again after a write whose answer could not be read. */
export function getSchedule(api: ApiClient, scheduleId: number) {
  return api.request({ path: `/api/schedules/${idSegment(scheduleId)}`, schema: scheduleResponseSchema });
}

export function createSchedule(api: ApiClient, body: { name: string; term: string }) {
  return api.request({ method: "POST", path: "/api/schedules", body, schema: scheduleResponseSchema });
}

export function renameSchedule(api: ApiClient, scheduleId: number, name: string) {
  return api.request({
    method: "PATCH",
    path: `/api/schedules/${idSegment(scheduleId)}`,
    body: { name },
    schema: scheduleResponseSchema,
  });
}

export function deleteSchedule(api: ApiClient, scheduleId: number) {
  return evenIfUnreadable(
    api.request({ method: "DELETE", path: `/api/schedules/${idSegment(scheduleId)}`, schema: deletedResponseSchema }),
    () => ({ deleted: true }),
  );
}

/** The response has the warnings but not the schedule; refetch the list to show the section. */
export function addScheduleSection(api: ApiClient, scheduleId: number, body: ApiScheduleCourseAddRequest) {
  return evenIfUnreadable(
    api.request({ method: "POST", path: `/api/schedules/${idSegment(scheduleId)}/courses`, body, schema: scheduleCourseAddResponseSchema }),
    () => ({ added: true, warnings: [] }),
  );
}

/** Removes by class number, not by the schedule row id. */
export function removeScheduleSection(api: ApiClient, scheduleId: number, classNumber: number) {
  return evenIfUnreadable(
    api.request({ method: "DELETE", path: `/api/schedules/${idSegment(scheduleId)}/courses/${idSegment(classNumber)}`, schema: deletedResponseSchema }),
    () => ({ deleted: true }),
  );
}

export function applyScheduleChanges(api: ApiClient, scheduleId: number, changes: readonly ApiScheduleChangeRequest[]) {
  return api.request({
    method: "POST",
    path: `/api/schedules/${idSegment(scheduleId)}/apply-changes`,
    body: { changes },
    schema: applyChangesResponseSchema,
  });
}

export function listScheduleAiThreads(api: ApiClient, scheduleId: number, signal?: AbortSignal) {
  return api.request({ path: `/api/schedules/${idSegment(scheduleId)}/ai-threads`, schema: scheduleAiThreadsSchema, signal });
}

export function getScheduleAiMessages(api: ApiClient, scheduleId: number, threadId: number, signal?: AbortSignal) {
  return api.request({
    path: `/api/schedules/${idSegment(scheduleId)}/ai-threads/${idSegment(threadId)}/messages`,
    schema: scheduleAiMessagesSchema,
    signal,
  });
}

/** Body of POST /api/schedules/{id}/ai-assist. Leaving out `thread_id` starts a new thread. */
interface ApiAiAssistRequest {
  message: string;
  schedule_names: readonly string[];
  attachments: readonly string[];
  thread_id?: number;
}

export function sendScheduleAiMessage(api: ApiClient, scheduleId: number, body: ApiAiAssistRequest) {
  return api.request({
    method: "POST",
    path: `/api/schedules/${idSegment(scheduleId)}/ai-assist`,
    body,
    schema: aiAssistResponseSchema,
    timeout: "ai",
  });
}
