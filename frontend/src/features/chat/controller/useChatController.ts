import { useCallback, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { type ApiError, useChatThread, useChatThreads, useUsage } from "@/api";
import { routes } from "@/app/routes";
import { useSession } from "@/auth/AuthContext";
import type { ChatThread, ChatThreadSummary } from "@/domain/chat";
import { type AiLimit, composerCopy, useAttachments } from "@/features/ai-kit";
import { conversationItems, type ConversationItem, newestMessageId, type PendingQuestion } from "../lib/conversation";
import { type ChatOutcome, currentNewChat, setOutcome, useOutcome, useOutgoing } from "../state/chatSession";
import { chatUiStore, type ConversationKey, moveDraft, setLastOpen, writeDraft } from "../state/chatUiStore";
import { usePendingSend } from "../state/pendingSendStore";
import { type ChatComposer, useChatComposer } from "./useChatComposer";
import { type ChatView, useChatView } from "./useChatView";
import { useConversationFiles } from "./useConversationFiles";
import { useOrphanedSend } from "./useOrphanedSend";
import { useStillHere } from "./useStillHere";

/** Why Send is off while a message in another conversation waits for its answer. */
const WAITING_ELSEWHERE = "Send is off while a reply in another chat is on its way. You can keep typing.";

/** The limits that take the composer's place (spec e, Composer: locked variants). */
type ComposerLock = Exclude<AiLimit, "other">;

export interface ChatController {
  view: ChatView;
  /** The conversation the composer and its outcome belong to; null while `/app/chat` decides. */
  conversation: ConversationKey | null;
  missingThread: boolean;
  threads: UseQueryResult<ChatThreadSummary[], ApiError>;
  /** The open thread's query (idle in the new chat). */
  thread: UseQueryResult<ChatThread, ApiError>;
  items: ConversationItem[];
  /** The question this conversation is waiting on. */
  waitingOn: PendingQuestion | null;
  /** The thread any question is waiting on, wherever the student is (it cannot be deleted meanwhile). */
  waitingThreadId: number | null;
  outcome: ChatOutcome | null;
  /** What replaces the composer, if anything. */
  lock: ComposerLock | null;
  budgetSpent: boolean;
  /** User messages left in the open thread. */
  messagesLeft: number | null;
  composer: ChatComposer & { sendOffReason: string | null };
  /** "New chat". `carryDraft` takes the box (text and files) along, from a thread that is full. */
  startNewChat: (options?: { carryDraft?: boolean; replace?: boolean }) => void;
  /** A thread was deleted: its draft and outcome go, and if it was open a new chat takes its place. */
  forgetThread: (threadId: number) => void;
}

function lockOf(outcome: ChatOutcome | null, thread: ChatThread | undefined, budgetSpent: boolean): ComposerLock | null {
  if (budgetSpent) return "budget";
  if (outcome?.kind === "failed" && outcome.failure.kind === "limit" && outcome.failure.limit !== "other") return outcome.failure.limit;
  if (thread !== undefined && (thread.isLocked || thread.messagesRemaining <= 0)) return "threadLocked";
  return null;
}

/**
 * The chat page's state and actions (map 6.4 WP-17): which conversation is open (in the URL),
 * its messages and the question it waits on, what became of the last message, and the composer
 * bound to that conversation, so every answer lands in the thread it was asked in (CH-14).
 */
export function useChatController(): ChatController {
  const { user } = useSession();
  // /app pages render signed in only (RequireAuth); "" never matches a stored account.
  const userId = user?.id ?? "";
  const navigate = useNavigate();
  const threads = useChatThreads();
  const { view, missingThread, startNewChat: openNewChat, threadGone: leaveGoneThread, clearMissingThread } = useChatView(threads);
  const threadId = view.kind === "thread" ? view.threadId : null;
  const conversation: ConversationKey | null = view.kind === "thread" ? view.threadId : view.kind === "new" ? "new" : null;
  const attachments = useAttachments();
  const files = useConversationFiles(attachments, conversation);
  // The thread's draft moves to the new chat that replaces it, and its files with it.
  const threadGone = useCallback(
    (goneId: number) => {
      files.move(goneId, "new");
      leaveGoneThread(goneId);
    },
    [files, leaveGoneThread],
  );
  const thread = useChatThread(threadId);
  const usage = useUsage();
  const pending = usePendingSend();
  const outgoing = useOutgoing(userId);
  const outcome = useOutcome(userId, conversation ?? "new");

  useOrphanedSend(userId, pending !== null && outgoing === null ? pending : null);

  const gone = thread.error?.kind === "not_found";
  useEffect(() => {
    if (gone && threadId !== null) threadGone(threadId);
  }, [gone, threadId, threadGone]);

  let waitingOn: PendingQuestion | null = null;
  if (pending !== null && view.kind === "thread" && pending.threadId === view.threadId) waitingOn = pending;
  if (pending !== null && view.kind === "new" && pending.threadId === null && pending.newChat === view.newChat) waitingOn = pending;

  const messages = thread.data?.messages;
  const standingFor = outcome?.kind === "turnFailed" ? outcome.replyId : null;
  const items = useMemo(() => conversationItems(messages ?? [], waitingOn, standingFor), [messages, waitingOn, standingFor]);

  const budgetFailure = outcome?.kind === "failed" && outcome.failure.kind === "limit" && outcome.failure.limit === "budget";
  const budgetSpent = budgetFailure || (usage.data !== undefined && usage.data.spend.remaining <= 0);
  const lock = conversation === null ? null : lockOf(outcome, thread.data, budgetSpent);

  let blockedReason: string | null = null;
  if (waitingOn !== null) blockedReason = composerCopy.waitingForReply;
  else if (pending !== null) blockedReason = WAITING_ELSEWHERE;
  else if (conversation === null || (view.kind === "thread" && thread.data === undefined)) blockedReason = composerCopy.threadLoading;

  // Follows a new chat's thread once it exists, unless the student has moved on (CH-14).
  const stillHere = useStillHere();
  const onThreadCreated = useCallback(
    (createdId: number, newChat: number) => {
      if (currentNewChat() !== newChat || chatUiStore.getState().lastOpen !== "new") return;
      moveDraft("new", createdId);
      setLastOpen(createdId);
      if (!stillHere()) return;
      files.move("new", createdId);
      navigate(routes.chatThread(createdId), { replace: true });
    },
    [files, navigate, stillHere],
  );

  const composer = useChatComposer({
    userId,
    attachments,
    files,
    conversation,
    newChat: view.kind === "new" ? view.newChat : currentNewChat(),
    afterMessageId: messages === undefined ? null : newestMessageId(messages),
    blocked: blockedReason !== null || lock !== null,
    onThreadCreated,
    onThreadGone: threadGone,
  });
  // Send is off exactly when the composer would not send: a message still out from this tab (an
  // earlier account's, after a switch) says so too, rather than leaving a Send that does nothing.
  const sendOffReason = composer.uploading ? composerCopy.uploading : (blockedReason ?? (composer.busy ? composerCopy.waitingForReply : null));

  const startNewChat = useCallback(
    ({ carryDraft = false, replace = false }: { carryDraft?: boolean; replace?: boolean } = {}) => {
      if (!carryDraft) files.forget("new");
      else if (conversation !== null) files.move(conversation, "new");
      setOutcome(userId, "new", null);
      openNewChat(carryDraft && conversation !== null ? { carryDraftFrom: conversation, replace } : { replace });
    },
    [files, conversation, openNewChat, userId],
  );

  const forgetThread = useCallback(
    (deletedId: number) => {
      writeDraft(deletedId, "");
      files.forget(deletedId);
      setOutcome(userId, deletedId, null);
      // A chat less: the 30-chat limit no longer stands in the new chat's way.
      setOutcome(userId, "new", null);
      if (deletedId === threadId) startNewChat({ replace: true });
    },
    [files, startNewChat, threadId, userId],
  );

  // A message sent from the new chat retires the notice about a missing thread.
  useEffect(() => {
    if (waitingOn !== null) clearMissingThread();
  }, [waitingOn, clearMissingThread]);

  return {
    view,
    conversation,
    missingThread,
    threads,
    thread,
    items,
    waitingOn,
    waitingThreadId: pending?.threadId ?? null,
    outcome,
    lock,
    budgetSpent,
    messagesLeft: thread.data?.messagesRemaining ?? null,
    composer: { ...composer, sendOffReason },
    startNewChat,
    forgetThread,
  };
}
