import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { type ApiError, useScheduleAiMessages } from "@/api";
import { isUnanswered } from "@/domain/aiTurn";
import { canApplyProposal } from "@/domain/proposal";
import type { ScheduleAiConversation, ScheduleAiMessage } from "@/domain/scheduleAi";
import { type MessageOverlay, overlayKeys, saveMessageOverlay, useMessageOverlay } from "@/features/ai-kit";
import { type HeldReply, releaseReply, useHeldReply } from "../ai/heldReplies";
import type { ProposedSection } from "../lib/week";
import { updateScheduleConversation, useScheduleConversation } from "../stores/scheduleAiStore";

export interface LatestReply {
  threadId: number | null;
  conversation: UseQueryResult<ScheduleAiConversation, ApiError>;
  /** The student's last question in the thread and the answer to it. */
  question: ScheduleAiMessage | null;
  reply: ScheduleAiMessage | null;
  /** Where the answer's proposal card keeps its state; null until the answer has an id. */
  overlayKey: string | null;
  overlay: MessageOverlay | null;
  /** Proposals still waiting on the card, drawn on the week with their P-numbers. */
  waiting: ProposedSection[];
  /** Class numbers applied from the card while the page was open: they get the tick, once. */
  justApplied: number[];
  /** An answer that arrived and is not in the loaded thread yet: shown as it came until it is. */
  held: HeldReply | null;
  /**
   * The thread this schedule was on is gone from the account (deleted on another device, or dropped
   * by the server). It has been let go, so the next message starts a new conversation.
   */
  threadGone: boolean;
}

/** An overlay key no message has, for while there is no answer to read. */
const NO_ANSWER = "schedule-ai:none";

/** The newest message of that role from a turn the model answered: a failed turn is no reply, and holds no card. */
const lastOf = (messages: readonly ScheduleAiMessage[], role: ScheduleAiMessage["role"]) =>
  [...messages].reverse().find((message) => message.role === role && !isUnanswered(message.outcome)) ?? null;

/**
 * Writes a held answer's proposals and the question's file names to the message overlay once the
 * thread holds both messages, read after the answer came (so an older copy of the thread cannot
 * pair them with the wrong messages).
 */
function useSaveHeldReply(scheduleId: number, conversation: UseQueryResult<ScheduleAiConversation, ApiError>): HeldReply | null {
  const held = useHeldReply(scheduleId);
  const { data, dataUpdatedAt } = conversation;
  useEffect(() => {
    if (held === null || data === undefined || data.threadId !== held.threadId || dataUpdatedAt < held.at) return;
    const answer = data.messages[data.messages.length - 1];
    const question = data.messages[data.messages.length - 2];
    if (answer?.role !== "assistant" || question?.role !== "user" || question.content.trim() !== held.question) return;
    saveMessageOverlay(overlayKeys.scheduleAi(held.threadId, answer.id), { proposals: held.reply.proposals, targetScheduleId: scheduleId });
    if (held.attachmentNames.length > 0) saveMessageOverlay(overlayKeys.scheduleAi(held.threadId, question.id), { attachments: held.attachmentNames });
    releaseReply(scheduleId);
  }, [held, data, dataUpdatedAt, scheduleId]);
  return held;
}

/**
 * Lets go of a stored thread the server no longer has (404), so it is never sent again, and says so
 * until another thread is on (a new message, or one opened from the history).
 */
function useForgetMissingThread(scheduleId: number, threadId: number | null, conversation: UseQueryResult<ScheduleAiConversation, ApiError>): boolean {
  const [goneFrom, setGoneFrom] = useState<number | null>(null);
  // Once another thread is on, the note has done its job: a later New conversation is not "gone".
  if (goneFrom !== null && threadId !== null) setGoneFrom(null);
  const missing = threadId !== null && conversation.error?.kind === "not_found";
  useEffect(() => {
    if (!missing) return;
    updateScheduleConversation(scheduleId, { threadId: null });
    setGoneFrom(scheduleId);
  }, [missing, scheduleId]);
  return goneFrom === scheduleId && threadId === null;
}

/**
 * The schedule's current Schedule AI answer and its proposals (spec f, Schedule): the panel shows the
 * question and the card, and the week draws each waiting add or swap as a dashed block with its
 * P-number. Removed rows, a dismissed card and an applied one draw nothing.
 */
export function useLatestReply(scheduleId: number): LatestReply {
  const { threadId } = useScheduleConversation(scheduleId);
  const conversation = useScheduleAiMessages(scheduleId, threadId);
  const held = useSaveHeldReply(scheduleId, conversation);
  const threadGone = useForgetMissingThread(scheduleId, threadId, conversation);
  const messages = conversation.data?.messages ?? [];
  const reply = lastOf(messages, "assistant");
  const question = lastOf(messages, "user");
  const overlayKey = threadId === null || reply === null ? null : overlayKeys.scheduleAi(threadId, reply.id);
  const overlay = useMessageOverlay(overlayKey ?? NO_ANSWER);
  const [openedAt] = useState(() => Date.now());

  const waiting = useMemo<ProposedSection[]>(() => {
    if (overlay === null || overlay.card.dismissed || overlay.card.applied !== null) return [];
    return overlay.proposals.flatMap((proposal, index) => {
      const drawn = (proposal.action === "add" || proposal.action === "swap") && canApplyProposal(proposal);
      if (!drawn || proposal.section === null || overlay.card.removed.includes(index)) return [];
      return [{ section: proposal.section, number: index + 1, replaces: proposal.replaces?.classNumber ?? null }];
    });
  }, [overlay]);

  const justApplied = useMemo(() => {
    const applied = overlay?.card.applied ?? null;
    if (overlay === null || applied === null || applied.at < openedAt) return [];
    return applied.outcomes.flatMap(({ row, outcome }) => {
      const section = overlay.proposals[row]?.action === "remove" ? null : (overlay.proposals[row]?.section ?? null);
      return outcome === "applied" && section !== null ? [section.classNumber] : [];
    });
  }, [overlay, openedAt]);

  return { threadId, conversation, question, reply, overlayKey, overlay, waiting, justApplied, held, threadGone };
}
