import type { ReactNode } from "react";
import { AddIcon } from "@/components/common/icons";
import { StatusMark } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { limits } from "@/content/limits";
import { cn } from "@/lib/cn";
import { LockedComposer } from "../composer/LockedComposer";
import { type Assistant, contactCopy, yourDraft } from "../copy";
import type { AiLimit } from "../send/aiFailure";
import { ErrorRow } from "./ErrorRow";

const BUDGET = `$${limits.aiSpendUsd.toFixed(2)}`;

/** Messages left at or under this count are a warning (CH-24, AI-17). */
export const FEW_MESSAGES_LEFT = 5;

export interface LimitNoticeProps {
  limit: AiLimit;
  assistant: Assistant;
  /** The schedule Schedule AI talks about ("Plan A"). */
  scheduleName?: string;
  /**
   * Chat, the moment the limit hit: the draft (and this many files) is kept for the next chat, and
   * the notice says so instead of repeating the limit the conversation already shows.
   */
  draftKept?: { fileCount: number };
  /** A last sentence of the page's own ("You can still apply P1."). */
  note?: string;
  onStartNew?: () => void;
  /** Opens the list of threads, where old ones can be deleted (CH-19, the 30-thread limit). */
  onOpenHistory?: () => void;
  className?: string;
}

function sentence({ limit, assistant, scheduleName = "your schedule", draftKept }: LimitNoticeProps): string {
  const perThread = assistant === "chat" ? limits.chatMessagesPerThread : limits.scheduleAiMessagesPerThread;
  if (assistant === "chat") {
    switch (limit) {
      case "threadMessages":
        if (draftKept !== undefined) return `${yourDraft("chat", draftKept.fileCount)} ${draftKept.fileCount === 0 ? "is" : "are"} kept for the new chat.`;
        return `This thread has reached ${perThread} messages. You can still read it.`;
      case "threadLocked":
        return `This thread has reached ${perThread} messages. You can still read it.`;
      case "threadCount":
        return `You’ve reached the ${limits.chatThreads}-chat limit. Delete an old chat to start a new one.`;
      case "budget":
        return `You’ve reached the ${BUDGET} AI usage limit. Courses, schedules and the watchlist still work.`;
      case "other":
        return "You’ve reached a usage limit. Courses, schedules and the watchlist still work.";
    }
  }
  switch (limit) {
    case "threadMessages":
      return `Start a new conversation to keep asking about ${scheduleName}.`;
    case "threadLocked":
      return `This conversation used all ${perThread} messages, so it is read-only.`;
    case "threadCount":
      return `You’ve reached the ${limits.scheduleAiThreads}-conversation limit. Delete an old conversation to start a new one.`;
    case "budget":
      return `You’ve reached the ${BUDGET} AI usage limit. ${scheduleName}, Courses and the watchlist still work.`;
    case "other":
      return `You’ve reached a usage limit. ${scheduleName}, Courses and the watchlist still work.`;
  }
}

function nextStep({ limit, assistant, onStartNew, onOpenHistory }: LimitNoticeProps): ReactNode {
  if ((limit === "threadMessages" || limit === "threadLocked") && onStartNew !== undefined) {
    return (
      <Button size="sm" onClick={onStartNew}>
        <AddIcon size={16} />
        {assistant === "chat" ? "Start a new chat" : "New conversation"}
      </Button>
    );
  }
  if (limit === "budget") {
    return (
      <Button asChild variant="link">
        <a href={contactCopy.href}>{contactCopy.emailLabel}</a>
      </Button>
    );
  }
  if (limit === "threadCount" && onOpenHistory !== undefined) {
    return (
      <Button variant="secondary" size="sm" onClick={onOpenHistory}>
        {assistant === "chat" ? "Open chats" : "Open conversations"}
      </Button>
    );
  }
  return null;
}

/**
 * The composer's place once a limit is reached (CH-19, CH-24, AI-17; spec e Composer, locked
 * variants): one sentence and the matching next step. A full thread offers a new one; the budget
 * offers the contact address; 30 threads offers the list to delete one from.
 */
export function LimitNotice(props: LimitNoticeProps) {
  const message = props.note === undefined ? sentence(props) : `${sentence(props)} ${props.note}`;
  return <LockedComposer message={message} action={nextStep(props)} className={props.className} />;
}

/** The server's own limit sentence, in the conversation (CH-19, AI-17: "the panel shows the server's own message"). */
export function LimitRow({ message, className }: { message: string; className?: string }) {
  return <ErrorRow message={message} className={className} />;
}

/**
 * "13 of 15 messages left" (CH-24, AI-17; spec f, AI Chat page head). From five left it turns to
 * caution, and at none it is the Full mark in the error colour.
 */
export function MessagesLeft({ remaining, limit, className }: { remaining: number; limit: number; className?: string }) {
  const left = Math.max(0, remaining);
  const tone = left === 0 ? "full" : left <= FEW_MESSAGES_LEFT ? "nearlyFull" : null;
  return (
    <span
      data-tone={tone ?? "plain"}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-small",
        tone === "full" ? "text-destructive" : tone === "nearlyFull" ? "text-warning" : "text-muted-foreground",
        className,
      )}
    >
      {tone !== null && <StatusMark tone={tone} />}
      <span>
        <span className="font-mono tabular">{left}</span> of {limit} messages left
      </span>
    </span>
  );
}
