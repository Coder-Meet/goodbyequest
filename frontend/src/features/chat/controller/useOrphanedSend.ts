import { useEffect, useLayoutEffect, useRef } from "react";
import { TIMEOUT_BUDGET_MS, useChatThread } from "@/api";
import { isUnanswered } from "@/domain/aiTurn";
import { draftAfterFailure, unansweredFailure } from "@/features/ai-kit";
import { getStoreUser } from "@/stores/createUserStore";
import { replyAfter } from "../lib/conversation";
import { setOutcome } from "../state/chatSession";
import { type ConversationKey, readDraft, writeDraft } from "../state/chatUiStore";
import { type PendingSend, setPendingSend } from "../state/pendingSendStore";

/** When the thread of a question left waiting by a reload is checked again (map 5.5). */
const ORPHAN_CHECKS_MS: readonly number[] = [5_000, 15_000, 30_000];

/**
 * A question left waiting by a reload (CH-18, BUG-32): no request is running for it any more, but
 * the server may still answer. Its thread is checked when the page loads and again 5, 15 and 30
 * seconds later; the answer, when it comes, simply appears. A reply that says the turn timed out or
 * failed settles it as a live one would: the question back in its box and the failure row with
 * Retry. If no reply came, the question goes back in its box and the conversation offers Retry. A
 * question older than the AI time budget is checked once. One that never left (its new chat had no
 * thread yet) goes straight back in the box.
 */
export function useOrphanedSend(userId: string, orphan: PendingSend | null): void {
  const thread = useChatThread(orphan?.threadId ?? null);
  const latest = useRef({ orphan, refetch: thread.refetch });
  useLayoutEffect(() => {
    latest.current = { orphan, refetch: thread.refetch };
  });

  const messages = thread.data?.messages;
  const reply = orphan !== null && messages !== undefined ? replyAfter(messages, orphan.afterMessageId) : undefined;
  const replyId = reply?.id ?? null;
  const replyOutcome = reply?.outcome ?? null;
  useEffect(() => {
    const question = latest.current.orphan;
    if (replyId === null || replyOutcome === null || question === null) return;
    // A check that ends after another account signed in writes nothing into its stores (G-15).
    if (getStoreUser() !== userId) return;
    setPendingSend(null);
    if (!isUnanswered(replyOutcome) || question.threadId === null) return;
    writeDraft(question.threadId, draftAfterFailure(readDraft(question.threadId), question.text));
    setOutcome(userId, question.threadId, { kind: "turnFailed", failure: unansweredFailure(replyOutcome), replyId });
  }, [replyId, replyOutcome, userId]);

  // One schedule per question, keyed by when it was asked.
  const startedAt = orphan?.startedAt ?? null;
  useEffect(() => {
    const question = latest.current.orphan;
    if (startedAt === null || question === null) return;
    const giveUp = (key: ConversationKey) => {
      // A check that ends after another account signed in writes nothing into its stores (G-15).
      if (getStoreUser() !== userId) return;
      setPendingSend(null);
      writeDraft(key, draftAfterFailure(readDraft(key), question.text));
      setOutcome(userId, key, { kind: key === "new" ? "unsent" : "unanswered" });
    };
    const threadId = question.threadId;
    if (threadId === null) {
      giveUp("new");
      return;
    }
    const checks = Date.now() - startedAt > TIMEOUT_BUDGET_MS.ai ? [0] : ORPHAN_CHECKS_MS;
    const last = checks.length - 1;
    const timers = checks.map((delay, index) =>
      window.setTimeout(() => {
        void latest.current.refetch().then(({ data }) => {
          // A reply of either kind is settled by the effect above.
          if (index === last && (data === undefined || replyAfter(data.messages, question.afterMessageId) === undefined)) giveUp(threadId);
        });
      }, delay),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [startedAt, userId]);
}
