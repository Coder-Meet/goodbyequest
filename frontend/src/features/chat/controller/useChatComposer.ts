import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type ApiError, isApiError, queryKeys, useChatSend, useCreateChatThread } from "@/api";
import { isUnanswered, type UnansweredReason } from "@/domain/aiTurn";
import type { ChatThread } from "@/domain/chat";
import {
  type AttachmentsController,
  classifyAiFailure,
  draftAfterCommit,
  draftAfterFailure,
  isBusy,
  type OutgoingMessage,
  overlayKeys,
  saveMessageOverlay,
  type SendResult,
  unansweredFailure,
  useSendWithUploads,
} from "@/features/ai-kit";
import { getStoreUser } from "@/stores/createUserStore";
import { replyAfter } from "../lib/conversation";
import { newThreadTitle } from "../lib/titles";
import { claimOutgoing, currentNewChat, currentOutgoing, type Outgoing, releaseOutgoing, setOutcome, setOutgoing, useOutgoing, watchOutgoing } from "../state/chatSession";
import { unlessLeaving, watchForLeave } from "../state/pageLeaving";
import { type ConversationKey, readDraft, useDraft, writeDraft } from "../state/chatUiStore";
import { pendingThreadCreated, setPendingSend } from "../state/pendingSendStore";
import type { ConversationFiles } from "./useConversationFiles";

/** Where a message was sent from. Its `threadId` is filled in once a new chat's thread exists. */
interface SendOrigin {
  userId: string;
  conversation: ConversationKey;
  /** The new chat it was asked in (`chatSession`), when `conversation` is "new". */
  newChat: number;
  afterMessageId: number | null;
  threadId: number | null;
}

/**
 * How a sent message ended, when the server took it: answered, the warm-up notice (nothing saved),
 * a turn the server stored unanswered (`status` "timeout" or "error"), with its reply's id, or a
 * turn stored whose reply cannot be read here.
 */
type Delivered = { kind: "answered" } | { kind: "warmingUp" } | { kind: "unanswered"; reason: UnansweredReason; replyId: number } | { kind: "unread" };

export interface ChatComposerOptions {
  userId: string;
  /** The box's files, which belong to the conversation on screen (`files`). */
  attachments: AttachmentsController;
  files: ConversationFiles;
  /** The conversation on screen; null while `/app/chat` decides which. */
  conversation: ConversationKey | null;
  newChat: number;
  /** The newest message of the open thread, which the answer will come after. */
  afterMessageId: number | null;
  /** Something besides this composer's own send stops a message now: a reply awaited, a lock, a thread loading. */
  blocked: boolean;
  /** A new chat's thread was created for the message on its way. */
  onThreadCreated: (threadId: number, newChat: number) => void;
  /** The server no longer has the thread the message was sent to (CH-30). */
  onThreadGone: (threadId: number) => void;
}

export interface ChatComposer {
  attachments: AttachmentsController;
  /** Upload progress of the box's files, by attachment id, for their chips. */
  uploads: Readonly<Record<string, "uploading" | "uploaded">>;
  /** A message from this tab is on its way, from this page or one left since. */
  busy: boolean;
  /** Its files are still going up (Send says so). */
  uploading: boolean;
  /** Whether a message may go now: nothing blocks it and no earlier one is uploading or sending. Quick prompts, Retry and Send again ask it too. */
  canSend: boolean;
  /** Sends a message. Resolves once it has an answer, failed or was not sent at all. */
  submit: (message: OutgoingMessage) => Promise<void>;
  /** Sends what is in the box: the text and files a failure put back there (CH-23). */
  sendBox: () => Promise<void>;
  draft: string;
  setDraft: (text: string) => void;
}

/**
 * What the thread's cached messages say became of the question, if anything (the hook read the
 * thread again after a timeout, CH-21): the server may have finished it, answered or not.
 */
function settledInCache(queryClient: QueryClient, threadId: number, afterMessageId: number | null): Delivered | null {
  const thread = queryClient.getQueryData<ChatThread>(queryKeys.chatThread(threadId));
  const reply = thread === undefined ? undefined : replyAfter(thread.messages, afterMessageId);
  if (reply === undefined) return null;
  return isUnanswered(reply.outcome) ? { kind: "unanswered", reason: reply.outcome, replyId: reply.id } : { kind: "answered" };
}

/** Writes for the account the message was sent from, and never for one signed in since (G-15). */
const stillSignedIn = (origin: SendOrigin) => getStoreUser() === origin.userId;

/** The chips of a message another instance of the page is uploading: all going up, as far as this one knows. */
function uploadsOf(outgoing: Outgoing | null, owner: symbol): Readonly<Record<string, "uploading">> {
  if (outgoing?.phase !== "uploading" || outgoing.owner === owner) return {};
  return Object.fromEntries(outgoing.attachments.map((attachment) => [attachment.id, "uploading" as const]));
}

/**
 * The composer's message, bound to the conversation it was sent from (CH-05 to CH-11, CH-14, CH-23,
 * CH-25; BUG-31, BUG-35). A new chat's thread is created first, titled from the message, and kept
 * for a retry. The answer is written into that thread whatever is on screen by then; a failure goes
 * back into that conversation's box with its files. All of this lands in stores, never in component
 * state, so it holds while the student is on another page (CH-17). One message is out at a time in
 * the tab (`claimOutgoing`), from the press on, so a page left during an upload and opened again
 * shows that message still going up and cannot send it a second time.
 */
export function useChatComposer(options: ChatComposerOptions): ChatComposer {
  const { userId, attachments, files, conversation, newChat, afterMessageId, blocked } = options;
  const createThread = useCreateChatThread().mutateAsync;
  const send = useChatSend().mutateAsync;
  const queryClient = useQueryClient();
  const [owner] = useState(() => Symbol("chat composer"));
  // Where the message on its way was sent from. The tab-wide claim keeps any other press from
  // replacing it before the kit commits it (BUG-31).
  const inFlight = useRef<SendOrigin | null>(null);
  const callbacks = useRef(options);
  useLayoutEffect(() => {
    callbacks.current = options;
  });

  const deliver = useCallback(
    async (from: SendOrigin, text: string, contexts: string[], attachmentNames: string[]): Promise<Delivered> => {
      let threadId = from.threadId;
      if (threadId === null) {
        const created = await createThread({ title: newThreadTitle(text, attachmentNames) });
        threadId = created.id;
        // Kept on the origin, so a failure from here on belongs to that thread and a retry reuses it.
        from.threadId = threadId;
        if (stillSignedIn(from)) {
          pendingThreadCreated(threadId);
          callbacks.current.onThreadCreated(threadId, from.newChat);
        }
      }
      try {
        const reply = await send({ threadId, message: text, attachments: contexts });
        if (reply.kind === "warmingUp") return { kind: "warmingUp" };
        if (reply.kind === "unanswered") return { kind: "unanswered", reason: reply.reason, replyId: reply.messageId };
        if (reply.kind === "unread") return { kind: "unread" };
        if (stillSignedIn(from)) {
          saveMessageOverlay(overlayKeys.chat(reply.messageId), { courses: reply.referencedCourses, proposals: reply.proposals, attachments: attachmentNames });
        }
        return { kind: "answered" };
      } catch (error) {
        // What the server finished after the time ran out was already fetched into the thread.
        const late = isApiError(error) && error.kind === "timeout" ? settledInCache(queryClient, threadId, from.afterMessageId) : null;
        if (late !== null) return late;
        throw error;
      }
    },
    [createThread, send, queryClient],
  );

  const sender = useSendWithUploads<Delivered>({
    send: ({ text, contexts, attachmentNames }) => {
      if (inFlight.current === null) return Promise.reject(new Error("A message was sent without a conversation."));
      return deliver(inFlight.current, text, contexts, attachmentNames);
    },
    onCommit: (message) => {
      const from = inFlight.current;
      if (from === null || !stillSignedIn(from)) return;
      writeDraft(from.conversation, draftAfterCommit(readDraft(from.conversation), message.text));
      files.sent(message.attachments);
      setOutcome(from.userId, from.conversation, null);
      setPendingSend({
        threadId: from.threadId,
        newChat: from.threadId === null ? from.newChat : null,
        text: message.text.trim(),
        attachmentNames: message.attachments.map((attachment) => attachment.name),
        startedAt: Date.now(),
        afterMessageId: from.afterMessageId,
      });
      setOutgoing(from.userId, { phase: "sending" });
    },
  });

  /** The message goes back in its conversation's box, with its files, which keep their uploads (CH-09, CH-23). */
  const restore = useCallback(
    (from: SendOrigin, message: OutgoingMessage) => {
      const key = from.threadId ?? "new";
      writeDraft(key, draftAfterFailure(readDraft(key), message.text));
      files.restoreTo(key, message.attachments);
    },
    [files],
  );

  const settleFailure = useCallback(
    (from: SendOrigin, error: ApiError) => {
      if (error.kind === "not_found" && from.conversation !== "new") {
        callbacks.current.onThreadGone(from.conversation);
        return;
      }
      // A new chat's thread that never got an answer: list it, so its draft and Retry can be found.
      if (from.conversation === "new" && from.threadId !== null) void queryClient.invalidateQueries({ queryKey: queryKeys.chatThreads() });
      setOutcome(from.userId, from.threadId ?? "new", { kind: "failed", failure: classifyAiFailure(error) });
    },
    [queryClient],
  );

  /** What becomes of a message once the kit is done with it. */
  const settle = useCallback(
    (from: SendOrigin, message: OutgoingMessage, result: SendResult<Delivered>) => {
      // Signed out meanwhile: nothing is written for the account, but its claim ends, so the same
      // student signing back in this tab finds no message on its way and can send (G-15).
      if (!stillSignedIn(from)) {
        releaseOutgoing(from.userId);
        return;
      }
      // Nothing went: the text and files are still in the box (CH-08).
      if ("skipped" in result || (!result.ok && result.failure.stage === "upload")) {
        setOutgoing(from.userId, null);
        return;
      }
      const settled = () => {
        setPendingSend(null);
        setOutgoing(from.userId, null);
      };
      if (!result.ok) {
        const { error } = result.failure;
        // A failure as the page is left was the leave cutting the request: the question stays
        // waiting for the next page (CH-18). Should the page stay after all, it is settled then.
        unlessLeaving(() => {
          if (!stillSignedIn(from)) {
            releaseOutgoing(from.userId);
            return;
          }
          settled();
          restore(from, message);
          settleFailure(from, error);
        });
        return;
      }
      settled();
      const delivered = result.reply;
      if (delivered.kind === "warmingUp") {
        // Nothing was saved: the message goes back in the box for "Send again" (CH-25).
        restore(from, message);
        setOutcome(from.userId, from.threadId ?? "new", { kind: "warmingUp" });
      } else if (delivered.kind === "unanswered") {
        // A failure like any other (never the server's apology as an answer): the row, Retry, and
        // the message back in its box. The stored turn stays out of the conversation meanwhile.
        restore(from, message);
        setOutcome(from.userId, from.threadId ?? "new", { kind: "turnFailed", failure: unansweredFailure(delivered.reason), replyId: delivered.replyId });
      } else if (delivered.kind === "unread") {
        // Sent and stored: said as such, never as a failure, and the message stays out of the box.
        setOutcome(from.userId, from.threadId ?? "new", { kind: "unread" });
      }
    },
    [restore, settleFailure],
  );

  // A message whose files were going up when an earlier instance of the page was left is shown as
  // that page showed it: its files with its conversation, going up, until the message has gone.
  useEffect(() => {
    const shown = currentOutgoing(userId);
    if (shown?.phase === "uploading" && shown.owner !== owner && (shown.conversation !== "new" || shown.newChat === currentNewChat())) {
      callbacks.current.files.restoreTo(shown.conversation, shown.attachments);
    }
    return watchOutgoing(userId, (next, previous) => {
      if (previous?.phase === "uploading" && previous.owner !== owner && next?.phase === "sending") callbacks.current.files.sent(previous.attachments);
    });
  }, [userId, owner]);

  const outgoing = useOutgoing(userId);
  // The kit's own state also counts: after an account switch the session starts afresh for the new
  // account while the old account's message may still be out.
  const busy = outgoing !== null || isBusy(sender.state);
  const canSend = !blocked && !busy;

  const submit = useCallback(
    async (message: OutgoingMessage) => {
      if (!canSend || conversation === null) return;
      const claimed = claimOutgoing(
        userId,
        message.attachments.length > 0 ? { phase: "uploading", owner, conversation, newChat, attachments: message.attachments } : { phase: "sending" },
      );
      if (!claimed) return;
      const from: SendOrigin = { userId, conversation, newChat, afterMessageId, threadId: conversation === "new" ? null : conversation };
      inFlight.current = from;
      const stopWatching = watchForLeave();
      try {
        settle(from, message, await sender.submit(message));
      } finally {
        stopWatching();
      }
    },
    [canSend, conversation, userId, owner, newChat, afterMessageId, sender, settle],
  );

  const key = conversation ?? "new";
  const draft = useDraft(key);
  const setDraft = useCallback((text: string) => writeDraft(key, text), [key]);
  const sendBox = useCallback(() => submit({ text: draft, attachments: attachments.items }), [submit, draft, attachments.items]);

  const adoptedUploads = useMemo(() => uploadsOf(outgoing, owner), [outgoing, owner]);
  const uploads = useMemo(() => ({ ...adoptedUploads, ...sender.uploads }), [adoptedUploads, sender.uploads]);

  return { attachments, uploads, busy, uploading: outgoing?.phase === "uploading", canSend, submit, sendBox, draft, setDraft };
}
