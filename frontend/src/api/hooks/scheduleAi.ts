import {
  skipToken,
  useMutation,
  type UseMutationResult,
  useMutationState,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  normalizeScheduleAiConversation,
  normalizeScheduleAiReply,
  normalizeScheduleAiThread,
  replyInConversation,
  type ScheduleAiConversation,
  type ScheduleAiReply,
  type ScheduleAiThreadSummary,
} from "@/domain/scheduleAi";
import { useApiClient } from "../useApiClient";
import { deleteThread } from "../endpoints/chat";
import { getScheduleAiMessages, listScheduleAiThreads, sendScheduleAiMessage } from "../endpoints/schedules";
import type { ApiError } from "../errors";
import { mutationKeys, queryKeys } from "../queryKeys";
import { evenIfUnreadable, readAgain } from "../unreadable";
import { isRecord } from "../isRecord";
import { ignoreNotFound } from "./util";

/** One schedule's Schedule AI threads (AI-10). Switched off while `scheduleId` is null. */
export function useScheduleAiThreads(scheduleId: number | null): UseQueryResult<ScheduleAiThreadSummary[], ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.scheduleAi(scheduleId),
    queryFn:
      scheduleId === null
        ? skipToken
        : async ({ signal }) => (await listScheduleAiThreads(api, scheduleId, signal)).map(normalizeScheduleAiThread),
  });
}

/** The messages of one past Schedule AI thread. Switched off while either id is null. */
export function useScheduleAiMessages(
  scheduleId: number | null,
  threadId: number | null,
): UseQueryResult<ScheduleAiConversation, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.scheduleAiThread(scheduleId, threadId),
    queryFn:
      scheduleId === null || threadId === null
        ? skipToken
        : async ({ signal }) =>
            normalizeScheduleAiConversation(await getScheduleAiMessages(api, scheduleId, threadId, signal)),
  });
}

export interface ScheduleAiSendVariables {
  scheduleId: number;
  message: string;
  /** Every schedule's name, so the AI can tell them apart. */
  scheduleNames: readonly string[];
  /** `context` strings from `useUploadFile`. */
  attachments: readonly string[];
  /** Null starts a new thread; the reply says which one. */
  threadId: number | null;
}

function isScheduleAiSendVariables(value: unknown): value is ScheduleAiSendVariables {
  return (
    isRecord(value) &&
    typeof value.scheduleId === "number" &&
    typeof value.message === "string" &&
    Array.isArray(value.scheduleNames) &&
    Array.isArray(value.attachments) &&
    (value.threadId === null || typeof value.threadId === "number")
  );
}

/**
 * Sends a message to Schedule AI (`ai` time budget). Whether it succeeds or fails, the schedule's
 * thread list is refetched before the result is reported (AI-19, AI-20), whether or not it is on
 * screen, as long as it is cached: after a failure the server may still have created the thread,
 * and a retry must continue it. Silent: the panel shows an error row.
 */
export function useScheduleAiSend(): UseMutationResult<ScheduleAiReply, ApiError, ScheduleAiSendVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<ScheduleAiReply, ApiError, ScheduleAiSendVariables>({
    mutationKey: mutationKeys.scheduleAiSend(),
    mutationFn: ({ scheduleId, message, scheduleNames, attachments, threadId }) =>
      evenIfUnreadable(
        sendScheduleAiMessage(api, scheduleId, {
          message,
          schedule_names: scheduleNames,
          attachments,
          ...(threadId === null ? {} : { thread_id: threadId }),
        }).then(normalizeScheduleAiReply),
        // The turn was stored even though its answer cannot be read: its thread (the newest, for a
        // new conversation) says how it ended, when it can be read and its newest turn is this
        // message; the same backend change usually reaches it too, and then the turn is sent with
        // a reply that cannot be read.
        async (): Promise<ScheduleAiReply> => {
          const threads = threadId === null ? await readAgain(() => listScheduleAiThreads(api, scheduleId)) : null;
          const thread = threadId ?? threads?.reduce<number | null>((newest, summary) => Math.max(newest ?? summary.id, summary.id), null) ?? null;
          if (thread === null) return { kind: "unread", threadId: null };
          const conversation = await readAgain(() => getScheduleAiMessages(api, scheduleId, thread));
          return (conversation === null ? null : replyInConversation(normalizeScheduleAiConversation(conversation), message)) ?? { kind: "unread", threadId: thread };
        },
      ),
    onSettled: async (_reply, _error, { scheduleId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage() });
      // A list read already on its way may predate the thread this message made, and a first read
      // (no list yet) would be handed back instead of a new one: it is cancelled first.
      await queryClient.cancelQueries({ queryKey: queryKeys.scheduleAi(scheduleId), exact: true });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.scheduleAi(scheduleId) }),
        // The invalidation refetches only what is on screen; the thread list is refetched while the
        // panel is closed too, so a retry finds a thread the server made (AI-19).
        queryClient.refetchQueries({ queryKey: queryKeys.scheduleAi(scheduleId), exact: true, type: "inactive" }),
      ]);
    },
    meta: { silent: true },
  });
}

/** Messages on their way to Schedule AI, from any component: the pending state outlives the page (AI-16). */
export function usePendingScheduleAiSends(): ScheduleAiSendVariables[] {
  return useMutationState({
    filters: { mutationKey: mutationKeys.scheduleAiSend(), status: "pending" },
    select: (mutation) => mutation.state.variables,
  }).filter(isScheduleAiSendVariables);
}

export interface DeleteScheduleAiThreadVariables {
  scheduleId: number;
  threadId: number;
}

/** Deletes a Schedule AI thread (ask first, AI-12). Silent: the panel words the failure. */
export function useDeleteScheduleAiThread(): UseMutationResult<void, ApiError, DeleteScheduleAiThreadVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, DeleteScheduleAiThreadVariables>({
    mutationFn: ({ threadId }) => ignoreNotFound(deleteThread(api, threadId)),
    onSuccess: async (_result, { scheduleId, threadId }) => {
      // A list request still in flight started before the delete; its answer would bring the row back.
      await queryClient.cancelQueries({ queryKey: queryKeys.scheduleAi(scheduleId), exact: true });
      queryClient.setQueryData<ScheduleAiThreadSummary[]>(queryKeys.scheduleAi(scheduleId), (threads) =>
        threads?.filter((thread) => thread.id !== threadId),
      );
      queryClient.removeQueries({ queryKey: queryKeys.scheduleAiThread(scheduleId, threadId) });
    },
    meta: { silent: true },
  });
}
