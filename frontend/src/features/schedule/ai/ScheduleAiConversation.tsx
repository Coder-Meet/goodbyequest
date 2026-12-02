import { useState } from "react";
import { type Term, useFailureWhileRetrying } from "@/api";
import { AddIcon, ArrowLeftIcon, ArrowRightIcon } from "@/components/common/icons";
import { StatusMark } from "@/components/common/StatusBadge";
import { ErrorState } from "@/components/states/ErrorState";
import { Button } from "@/components/ui/button";
import { limits } from "@/content/limits";
import { isUnanswered } from "@/domain/aiTurn";
import type { ScheduleAiMessage } from "@/domain/scheduleAi";
import {
  AdvisorReply,
  AiFailureRow,
  Composer,
  composerCopy,
  ConversationSkeleton,
  DropOverlay,
  LimitNotice,
  LimitRow,
  MarkdownMessage,
  MessagesLeft,
  overlayKeys,
  ProposalCard,
  sanitizeAiText,
  scheduleAiPlaceholder,
  StoppedEarlyNote,
  StudentTurn,
  UnansweredTurnRow,
  UnreadReplyNote,
  useMessageOverlay,
  WaitingIndicator,
  waitingLabel,
} from "@/features/ai-kit";
import { Stepper } from "@/components/states/Stepper";
import type { LatestReply } from "../hooks/useLatestReply";
import type { HeldReply } from "./heldReplies";
import { listNames } from "../lib/listNames";
import { AiHistory } from "./AiHistory";
import { STARTERS } from "./starters";
import { useScheduleAiChat } from "./useScheduleAiChat";

export interface ScheduleAiConversationProps {
  scheduleId: number;
  scheduleName: string;
  scheduleNames: readonly string[];
  term: Term;
  latest: LatestReply;
  onClose: () => void;
}

const SPEAKER = "Schedule AI";

interface AnswerProps {
  message: ScheduleAiMessage;
  threadId: number;
  term: Term;
  scheduleId: number;
  onAskAgain: (request: string) => void;
}

/** One answer, with the proposal card kept for it in this browser (AI-08). */
function Answer({ message, threadId, term, scheduleId, onAskAgain }: AnswerProps) {
  const key = overlayKeys.scheduleAi(threadId, message.id);
  const overlay = useMessageOverlay(key);
  const hasCard = overlay !== null && overlay.proposals.length > 0;
  // An answer that was only machine blocks, with no card kept for it here, has nothing to print (BUG-65).
  if (!hasCard && sanitizeAiText(message.content).trim() === "") return null;
  return (
    <AdvisorReply speaker={SPEAKER} time={message.createdAt} size="compact">
      <MarkdownMessage text={message.content} size="compact" />
      {message.outcome === "stoppedEarly" && <StoppedEarlyNote assistant="scheduleAi" answer={message.content} />}
      {hasCard && (
        <ProposalCard
          overlayKey={key}
          proposals={overlay.proposals}
          term={term}
          target={{ kind: "fixed", scheduleId }}
          proposedAt={message.createdAt}
          onAskAgain={onAskAgain}
        />
      )}
    </AdvisorReply>
  );
}

/**
 * The thread as printed. A turn the server stored unanswered while the failure row stands for it
 * (its question back in the box) is left out, as chat does: the row says what happened.
 */
function printedMessages(messages: readonly ScheduleAiMessage[], standingFor: string | null): readonly ScheduleAiMessage[] {
  const reply = messages.at(-1);
  const question = messages.at(-2);
  const stoodFor = standingFor !== null && reply?.role === "assistant" && isUnanswered(reply.outcome) && question?.role === "user" && question.content.trim() === standingFor;
  return stoodFor ? messages.slice(0, -2) : messages;
}

/** Whether the thread already ends with this question and its answer. */
const endsWith = (messages: readonly ScheduleAiMessage[], question: string) =>
  messages.at(-1)?.role === "assistant" && messages.at(-2)?.role === "user" && messages.at(-2)?.content.trim() === question;

function Question({ message, threadId }: { message: ScheduleAiMessage; threadId: number }) {
  const overlay = useMessageOverlay(overlayKeys.scheduleAi(threadId, message.id));
  return <StudentTurn text={message.content} time={message.createdAt} attachments={overlay?.attachments ?? []} size="compact" />;
}

/**
 * What the status line tells a screen reader when an answer arrives, once per answer and cleared by
 * the next question. Only this is announced: opening a thread or the history reads nothing out.
 */
function useAnswerNews(held: HeldReply | null, asking: boolean): string {
  const [seen, setSeen] = useState(held);
  const [news, setNews] = useState("");
  if (held !== seen) {
    setSeen(held);
    if (held !== null) setNews(answerNews(held.reply.proposals.length));
  }
  if (asking && news !== "") setNews("");
  return news;
}

function answerNews(proposals: number): string {
  if (proposals === 0) return "Schedule AI answered.";
  return `Schedule AI answered with ${proposals === 1 ? "a proposed change" : `${proposals} proposed changes`}.`;
}

/**
 * The Schedule AI conversation, open in the panel (AI-01 to AI-20; spec m.5): the printed turns of
 * this schedule's thread, the wait, an error with Retry and the question back in the box, the
 * limits with their next step, the history of this schedule's conversations, the three starters of
 * a new one, and the composer with files.
 */
export function ScheduleAiConversation({ scheduleId, scheduleName, scheduleNames, term, latest, onClose }: ScheduleAiConversationProps) {
  const chat = useScheduleAiChat(scheduleId, scheduleNames);
  const { threadId } = chat;
  const [historyOpen, setHistoryOpen] = useState(false);
  const { conversation } = latest;
  const conversationLoad = useFailureWhileRetrying(conversation);
  const data = conversation.data?.threadId === threadId ? conversation.data : undefined;
  const messages = printedMessages(data?.messages ?? [], chat.standingFor);
  // An answer that came while the thread was still loading is shown as it came, once.
  const held = latest.held !== null && latest.held.threadId === threadId && !endsWith(messages, latest.held.question) ? latest.held : null;
  const showHeld = held !== null;
  const loading = threadId !== null && conversation.isPending && !showHeld && conversationLoad.failure === null;
  const remaining = data?.messagesRemaining ?? held?.reply.messagesRemaining ?? limits.scheduleAiMessagesPerThread;
  const limit = chat.failure?.kind === "limit" ? chat.failure.limit : data?.isLocked === true || held?.reply.isLocked === true ? "threadLocked" : null;
  const isNew = threadId === null && chat.pending === null && chat.failure === null && !chat.unread;
  const askAgain = (request: string) => chat.setDraft(request);
  const fileCount = chat.sender.lastMessage?.attachments.length ?? 0;
  const news = useAnswerNews(latest.held, chat.pending !== null);
  // A thread the server no longer has is let go by useLatestReply and gets its own note, not Retry.
  const loadFailed = conversationLoad.failure !== null && conversationLoad.failure.kind !== "not_found" && data === undefined && !showHeld;
  const sendOffReason =
    chat.sender.status === "uploading"
      ? composerCopy.uploading
      : chat.pending !== null
        ? composerCopy.waitingForReply
        : loading
          ? composerCopy.threadLoading
          : null;

  return (
    <div
      className="relative grid min-h-[calc(100svh-56px)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] max-xl:min-h-[560px]"
      {...chat.attachments.dropZone.props}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        {/* A long schedule name gives way to the count, never pushing the panel wider than itself. */}
        <Button variant="link" className="min-h-10 min-w-0 gap-1.5 font-medium no-underline" onClick={onClose}>
          <ArrowLeftIcon size={16} />
          <span className="truncate">{scheduleName} details</span>
        </Button>
        {threadId === null ? (
          <span className="shrink-0 whitespace-nowrap text-small text-muted-foreground">
            <span className="font-mono">{limits.scheduleAiMessagesPerThread}</span> of {limits.scheduleAiMessagesPerThread} messages left
          </span>
        ) : loading ? null : (
          <MessagesLeft remaining={remaining} limit={limits.scheduleAiMessagesPerThread} className="shrink-0 whitespace-nowrap" />
        )}
      </header>
      <div className="flex items-center justify-between gap-2 px-4 pt-1">
        <Button variant="link" className="text-small" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>
          {historyOpen ? "Back to the conversation" : "Conversations"}
        </Button>
        {!isNew && (
          <Button variant="link" className="gap-1 text-small" onClick={chat.newConversation}>
            <AddIcon size={16} />
            New conversation
          </Button>
        )}
      </div>

      <p role="status" className="sr-only">
        {news}
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 pb-4 pt-1">
        {historyOpen ? (
          <AiHistory
            scheduleId={scheduleId}
            scheduleName={scheduleName}
            threads={chat.threads}
            currentThreadId={threadId}
            onOpen={(threadId) => {
              chat.openThread(threadId);
              setHistoryOpen(false);
            }}
            onDeletedCurrent={chat.newConversation}
          />
        ) : (
          <>
            {isNew && latest.threadGone && (
              <p role="status" className="flex items-baseline gap-2 pt-2 text-small">
                <StatusMark tone="unknown" />
                <span>That conversation is gone from your account, perhaps deleted on another device. Your next message starts a new one.</span>
              </p>
            )}
            {isNew && <NewConversation scheduleName={scheduleName} onStarter={(text) => chat.setDraft(text)} />}
            {loading && (
              <>
                <ConversationSkeleton speaker={SPEAKER} size="compact" />
                <p role="status" className="flex items-center gap-2 text-small text-muted-foreground">
                  <Stepper />
                  Loading this conversation…
                </p>
              </>
            )}
            {loadFailed && (
              <ErrorState
                message="This conversation didn’t load. Your messages are kept with your account."
                onRetry={() => void conversation.refetch()}
                retrying={conversationLoad.retrying}
              />
            )}
            {threadId !== null &&
              messages.map((message, index) => {
                if (message.role === "user") return <Question key={message.id} message={message} threadId={threadId} />;
                if (!isUnanswered(message.outcome)) {
                  return <Answer key={message.id} message={message} threadId={threadId} term={term} scheduleId={scheduleId} onAskAgain={askAgain} />;
                }
                // The conversation's last turn, with nothing on its way, can put its question back in the box.
                const question = messages[index - 1];
                const askable = index === messages.length - 1 && held === null && chat.pending === null && chat.failure === null && question?.role === "user";
                return (
                  <UnansweredTurnRow
                    key={message.id}
                    reason={message.outcome}
                    assistant="scheduleAi"
                    onAskAgain={askable ? () => askAgain(question.content) : undefined}
                  />
                );
              })}
            {held !== null && (
              <>
                <StudentTurn text={held.question} attachments={held.attachmentNames} size="compact" />
                <AdvisorReply speaker={SPEAKER} size="compact">
                  <MarkdownMessage text={held.reply.text} size="compact" />
                  {held.reply.stoppedEarly && <StoppedEarlyNote assistant="scheduleAi" answer={held.reply.text} />}
                </AdvisorReply>
              </>
            )}
            {chat.pending !== null && (
              <>
                <StudentTurn text={chat.pending.message} size="compact" />
                <WaitingIndicator since={chat.pending.since} label={waitingLabel.scheduleAi} />
              </>
            )}
            {chat.unread && <UnreadReplyNote assistant="scheduleAi" />}
            {chat.failure !== null &&
              (chat.failure.kind === "limit" ? (
                <LimitRow message={chat.failure.message} />
              ) : (
                <AiFailureRow
                  failure={chat.failure}
                  assistant="scheduleAi"
                  scheduleName={scheduleName}
                  fileCount={fileCount}
                  onRetry={chat.retry}
                  retrying={chat.sender.status !== "idle" && chat.sender.status !== "error"}
                />
              ))}
          </>
        )}
      </div>

      <div className="sticky bottom-0 bg-background px-4 pb-4">
        {limit === null ? (
          <Composer
            value={chat.draft}
            onValueChange={chat.setDraft}
            onSend={chat.submit}
            placeholder={scheduleAiPlaceholder(scheduleName)}
            note={composerCopy.scheduleAiNote}
            sendOffReason={sendOffReason}
            attachments={chat.attachments}
            uploads={chat.sender.uploads}
            label={`Ask Schedule AI about ${scheduleName}`}
            maxLength={limits.messageChars}
          />
        ) : (
          <LimitNotice
            limit={limit}
            assistant="scheduleAi"
            scheduleName={scheduleName}
            note={latest.waiting.length > 0 ? `You can still apply ${listNames(latest.waiting.map((proposal) => `P${proposal.number}`))}.` : undefined}
            onStartNew={chat.newConversation}
            onOpenHistory={() => setHistoryOpen(true)}
          />
        )}
      </div>
      <DropOverlay visible={chat.attachments.dropZone.isDragging} />
    </div>
  );
}

const STARTER_ROW =
  "flex min-h-11 w-full items-center justify-between gap-3 border-b border-border px-1 text-ui " +
  "transition-[background-color,padding] duration-base ease-settle ui-hover:bg-muted ui-hover:pl-2.5";

/** A new conversation (AI-02; spec m.5 `ai-new`): what Schedule AI reads, three starters that fill the box, the limits. */
function NewConversation({ scheduleName, onStarter }: { scheduleName: string; onStarter: (text: string) => void }) {
  return (
    <div className="grid gap-2.5 pt-2">
      <h3 className="text-title-3">Ask Schedule AI about {scheduleName}</h3>
      <p className="text-small text-muted-foreground">
        It reads {scheduleName}’s sections, conflicts and seats, and proposes changes you can apply or dismiss. Nothing changes until you apply one.
      </p>
      <div className="border-t-2 border-ink">
        {STARTERS.map((starter) => (
          <button key={starter} type="button" className={STARTER_ROW} onClick={() => onStarter(starter)}>
            <span>{starter}</span>
            <ArrowRightIcon size={16} />
          </button>
        ))}
      </div>
      <p className="text-small text-subtle">
        <span className="font-mono">{limits.scheduleAiMessagesPerThread}</span> messages per conversation ·{" "}
        <span className="font-mono">{limits.scheduleAiThreads}</span> conversations · a{" "}
        <span className="font-mono">${limits.aiSpendUsd.toFixed(2)}</span> AI budget per account
      </p>
    </div>
  );
}
