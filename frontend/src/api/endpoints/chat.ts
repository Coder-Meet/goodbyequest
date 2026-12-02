import type { ApiClient } from "../client";
import {
  chatResponseSchema,
  fileUploadResponseSchema,
  threadDetailSchema,
  threadSummariesSchema,
  threadSummarySchema,
} from "../schemas/chat";
import { deletedResponseSchema } from "../schemas/common";
import { usageSummarySchema } from "../schemas/usage";
import { evenIfUnreadable } from "../unreadable";
import { idSegment } from "./paths";

/** The chat threads only; Schedule AI threads are listed per schedule. */
export function listChatThreads(api: ApiClient, signal?: AbortSignal) {
  return api.request({ path: "/api/chat/threads", query: { thread_type: "chat" }, schema: threadSummariesSchema, signal });
}

/** Creating the thread first keeps the server from spending a second model call on a title. */
export function createChatThread(api: ApiClient, title: string) {
  return api.request({ method: "POST", path: "/api/chat/threads", body: { title }, schema: threadSummarySchema });
}

export function getChatThread(api: ApiClient, threadId: number, signal?: AbortSignal) {
  return api.request({ path: `/api/chat/threads/${idSegment(threadId)}`, schema: threadDetailSchema, signal });
}

/** Deletes a chat thread or a Schedule AI thread; both live in the same table. An unreadable acknowledgement still means deleted. */
export function deleteThread(api: ApiClient, threadId: number) {
  return evenIfUnreadable(api.request({ method: "DELETE", path: `/api/chat/threads/${idSegment(threadId)}`, schema: deletedResponseSchema }), () => ({ deleted: true }));
}

/** Body of POST /api/chat/message. The server reads the term from the profile, not from here. */
interface ApiChatMessageRequest {
  message: string;
  thread_id: number;
  /** `context` strings from the upload endpoint. */
  attachments: readonly string[];
}

export function sendChatMessage(api: ApiClient, body: ApiChatMessageRequest) {
  return api.request({ method: "POST", path: "/api/chat/message", body, schema: chatResponseSchema, timeout: "ai" });
}

export function uploadChatFile(api: ApiClient, file: File) {
  const form = new FormData();
  form.append("file", file);
  return api.request({ method: "POST", path: "/api/chat/upload", body: form, schema: fileUploadResponseSchema, timeout: "upload" });
}

export function getUsage(api: ApiClient, signal?: AbortSignal) {
  return api.request({ path: "/api/chat/usage", schema: usageSummarySchema, signal });
}
