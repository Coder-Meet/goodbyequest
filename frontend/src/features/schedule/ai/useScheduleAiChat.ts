import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { type ApiError, queryKeys, useScheduleAiSend, useScheduleAiThreads } from "@/api";
import type { ScheduleAiReply, ScheduleAiThreadSummary } from "@/domain/scheduleAi";
import {
  type AiFailure,
  type AttachmentsController,
  classifyAiFailure,
  draftAfterCommit,
  draftAfterFailure,
  type SendWithUploads,
  unansweredFailure,
  useAttachments,
  useSendWithUploads,
} from "@/features/ai-kit";
import { updateDraft, updateScheduleConversation, useScheduleConversation } from "../stores/scheduleAiStore";
import { holdReply } from "./heldReplies";
import { type PendingAsk, usePendingAsk } from "./usePendingAsk";

export interface ScheduleAiChat {
  threadId: number | null;
  threads: UseQueryResult<ScheduleAiThreadSummary[], ApiError>;
  draft: string;
  setDraft: (draft: string) => void;
  attachments: AttachmentsController;
  sender: SendWithUploads<ScheduleAiReply>;
  pending: PendingAsk | null;
  /** The last send failed; its message and files are back in the box (AI-18). */
  failure: AiFailure | null;
  /**
   * The question of a turn the server stored unanswered (`status` "timeout" or "error"), while the
   * failure row stands for it: that turn stays out of the conversation, its question being back in
   * the box. Null for any other failure.
   */
  standingFor: string | null;
  /** The last message was sent and stored, but its reply could not be read here: no failure, nothing back in the box. */
  unread: boolean;
  submit: () => void;
  retry: () => void;
  openThread: (threadId: number) => void;
  /** Clears the thread, the draft, the files and any failure (AI-13). */
  newConversation: () => void;
}

/**
 * One schedule's Schedule AI conversation (AI-03 to AI-20): the thread it is on and the draft are the
 * schedule's own and remembered, so another schedule never sends this one's thread (AI-09). Files go
 * up first, in order (AI-05); a reply's thread is kept (AI-07); after a failure the thread list is
 * read again and the thread the server made is continued, so a retry never starts another (AI-19).
 */
export function useScheduleAiChat(scheduleId: number, scheduleNames: readonly string[]): ScheduleAiChat {
  const queryClient = useQueryClient();
  const { threadId, draft } = useScheduleConversation(scheduleId);
  const threads = useScheduleAiThreads(scheduleId);
  const send = useScheduleAiSend();
  const attachments = useAttachments();
  const [failure, setFailure] = useState<AiFailure | null>(null);
  const [standingFor, setStandingFor] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const clearFailure = useCallback(() => {
    setFailure(null);
    setStandingFor(null);
    setUnread(false);
  }, []);

  const pending = usePendingAsk(scheduleId);

  const setDraft = useCallback((next: string) => updateScheduleConversation(scheduleId, { draft: next }), [scheduleId]);

  const sender = useSendWithUploads<ScheduleAiReply>({
    send: async ({ text, contexts, attachmentNames }) => {
      const sentOn = threadId;
      const known = new Set((queryClient.getQueryData<ScheduleAiThreadSummary[]>(queryKeys.scheduleAi(scheduleId)) ?? []).map((thread) => thread.id));
      const startedAt = Date.now();
      clearFailure();
      let reply: ScheduleAiReply;
      try {
        reply = await send.mutateAsync({ scheduleId, message: text, scheduleNames, attachments: contexts, threadId: sentOn });
      } catch (error) {
        // The send refetched the thread list before failing; a thread that is new since then is the
        // one the server made for this message, and the retry continues it (AI-19).
        if (sentOn === null) {
          const made = (queryClient.getQueryData<ScheduleAiThreadSummary[]>(queryKeys.scheduleAi(scheduleId)) ?? [])
            .filter((thread) => !known.has(thread.id))
            .sort((a, b) => b.id - a.id)[0];
          if (made !== undefined) updateScheduleConversation(scheduleId, { threadId: made.id });
        }
        setFailure(classifyAiFailure(error));
        throw error;
      }
      const replyThread = reply.threadId ?? sentOn;
      if (reply.kind === "answer" && replyThread !== null) holdReply(scheduleId, { threadId: replyThread, question: text, attachmentNames, reply, at: startedAt });
      if (replyThread !== null && replyThread !== sentOn) updateScheduleConversation(scheduleId, { threadId: replyThread });
      if (reply.kind === "unanswered") {
        // A failure like any other, never the server's apology as an answer: the row and Retry, which
        // continues the thread the turn was stored in. Throwing hands the question back to the box.
        setFailure(unansweredFailure(reply.reason));
        setStandingFor(reply.reason === "notReady" ? null : text);
        throw new Error("Schedule AI did not answer this turn.");
      }
      if (reply.kind === "unread") setUnread(true);
      return reply;
    },
    onCommit: (message) => {
      updateDraft(scheduleId, (current) => draftAfterCommit(current, message.text));
      attachments.clear(message.attachments);
    },
    onRestore: (message) => {
      updateDraft(scheduleId, (current) => draftAfterFailure(current, message.text));
      attachments.restore(message.attachments);
    },
  });

  const submit = () => {
    if (pending !== null) return;
    void sender.submit({ text: draft, attachments: attachments.items });
  };

  return {
    threadId,
    threads,
    draft,
    setDraft,
    attachments,
    sender,
    pending,
    failure,
    standingFor,
    unread,
    submit,
    retry: () => {
      clearFailure();
      void sender.retry();
    },
    openThread: (id) => {
      clearFailure();
      sender.reset();
      updateScheduleConversation(scheduleId, { threadId: id });
    },
    newConversation: () => {
      clearFailure();
      sender.reset();
      attachments.clear();
      updateScheduleConversation(scheduleId, { threadId: null, draft: "" });
    },
  };
}
