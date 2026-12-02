import {
  type QueryClient,
  skipToken,
  useMutation,
  type UseMutationResult,
  useMutationState,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  type ChatReply,
  type ChatThread,
  type ChatThreadSummary,
  normalizeChatReply,
  normalizeThread,
  normalizeThreadSummary,
  replyInThread,
} from "@/domain/chat";
import { useApiClient } from "../useApiClient";
import { createChatThread, deleteThread, getChatThread, listChatThreads, sendChatMessage } from "../endpoints/chat";
import type { ApiError } from "../errors";
import { mutationKeys, queryKeys } from "../queryKeys";
import { evenIfUnreadable, readAgain } from "../unreadable";
import { isRecord } from "../isRecord";
import { ignoreNotFound } from "./util";

/** The student's chat threads, most recently updated first (at most 50, the server's cap). */
export function useChatThreads(): UseQueryResult<ChatThreadSummary[], ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.chatThreads(),
    queryFn: async ({ signal }) => (await listChatThreads(api, signal)).map(normalizeThreadSummary),
  });
}

/**
 * One conversation. Always refetched when opened (`staleTime` 0); switching threads cancels the
 * previous request, so the last thread clicked is the one shown (CH-14). A 404 (deleted, or
 * another user's) is not retried. Switched off while `threadId` is null (a new chat).
 */
export function useChatThread(threadId: number | null): UseQueryResult<ChatThread, ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.chatThread(threadId),
    queryFn:
      threadId === null ? skipToken : async ({ signal }) => normalizeThread(await getChatThread(api, threadId, signal)),
    staleTime: 0,
  });
}

/**
 * Creates a thread before its first message is sent, titled by the caller. Keep its id for a
 * retry, so a failed first send does not leave an empty thread behind (BUG-35). The thread list
 * picks it up after its first reply. Silent: the chat shows an error row.
 */
export function useCreateChatThread(): UseMutationResult<ChatThreadSummary, ApiError, { title: string }> {
  const api = useApiClient();
  return useMutation<ChatThreadSummary, ApiError, { title: string }>({
    mutationFn: async ({ title }) =>
      normalizeThreadSummary(
        // Made even when its answer cannot be read: the newest thread of that title is the one.
        await evenIfUnreadable(createChatThread(api, title), async (error) => {
          const made = (await listChatThreads(api)).filter((thread) => thread.title === title).sort((a, b) => b.id - a.id)[0];
          if (made === undefined) throw error;
          return made;
        }),
      ),
    meta: { silent: true },
  });
}

export interface ChatSendVariables {
  threadId: number;
  message: string;
  /** `context` strings from `useUploadFile`. */
  attachments: readonly string[];
}

function isChatSendVariables(value: unknown): value is ChatSendVariables {
  return (
    isRecord(value) &&
    typeof value.threadId === "number" &&
    typeof value.message === "string" &&
    Array.isArray(value.attachments)
  );
}

/**
 * Refetches a thread's cached messages whether or not a component shows it: the student may have
 * switched to another thread while a send was waiting (CH-14). A plain invalidation would only
 * mark an unshown thread stale, leaving its old messages in the cache.
 */
/**
 * Reads the thread again once the server has answered. A read already on its way may have been
 * answered before the reply was saved, and TanStack Query hands back a first read still on its way
 * (a new chat's thread has no data yet) instead of starting another, so that read is cancelled first.
 */
async function refetchThread(queryClient: QueryClient, threadId: number): Promise<void> {
  await queryClient.cancelQueries({ queryKey: queryKeys.chatThread(threadId) });
  await queryClient.invalidateQueries({ queryKey: queryKeys.chatThread(threadId), refetchType: "all" });
}

/**
 * Sends a chat message (`ai` time budget). The reply is bound to the thread it was sent for: that
 * thread is refetched before the mutation resolves, so its cache holds both messages with their
 * server ids, whichever thread is open by then (CH-14). The warm-up notice saves nothing and
 * touches no cache (CH-25). After a timeout the thread is refetched before the error is reported,
 * because the server may have finished the answer (CH-21). Both refetches include a thread that
 * is no longer on screen, as long as it is still cached. Silent: the chat shows an error row, and
 * a `quota` error carries the server's own sentence (CH-19).
 */
export function useChatSend(): UseMutationResult<ChatReply, ApiError, ChatSendVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<ChatReply, ApiError, ChatSendVariables>({
    mutationKey: mutationKeys.chatSend(),
    mutationFn: ({ threadId, message, attachments }) =>
      evenIfUnreadable(
        sendChatMessage(api, { message, thread_id: threadId, attachments }).then(normalizeChatReply),
        // The turn was stored even though its answer cannot be read: the thread says how it ended,
        // when it can be read and its newest turn is this message; the same backend change usually
        // reaches it too.
        async (): Promise<ChatReply> => {
          const thread = await readAgain(() => getChatThread(api, threadId));
          return (thread === null ? null : replyInThread(normalizeThread(thread), message)) ?? { kind: "unread", threadId };
        },
      ),
    onSuccess: async (reply, { threadId }) => {
      if (reply.kind === "warmingUp") return;
      const listed = queryClient.getQueryData<ChatThreadSummary[]>(queryKeys.chatThreads())?.some((thread) => thread.id === threadId);
      // A new thread enters the list after its first reply (CH-11).
      if (listed !== true) void queryClient.invalidateQueries({ queryKey: queryKeys.chatThreads() });
      await refetchThread(queryClient, threadId);
    },
    onError: async (error, { threadId }) => {
      if (error.kind === "timeout") await refetchThread(queryClient, threadId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage() });
    },
    meta: { silent: true },
  });
}

/** Messages on their way, from any component: the pending state outlives the page (CH-17). */
export function usePendingChatSends(): ChatSendVariables[] {
  return useMutationState({
    filters: { mutationKey: mutationKeys.chatSend(), status: "pending" },
    select: (mutation) => mutation.state.variables,
  }).filter(isChatSendVariables);
}

/** Deletes a chat thread (ask first, CH-32). Silent: the page says "Failed to delete chat" (CH-31). */
export function useDeleteChatThread(): UseMutationResult<void, ApiError, number> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, number>({
    mutationFn: (threadId) => ignoreNotFound(deleteThread(api, threadId)),
    onSuccess: (_result, threadId) => {
      queryClient.setQueryData<ChatThreadSummary[]>(queryKeys.chatThreads(), (threads) =>
        threads?.filter((thread) => thread.id !== threadId),
      );
      queryClient.removeQueries({ queryKey: queryKeys.chatThread(threadId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chatThreads() });
    },
    meta: { silent: true },
  });
}
