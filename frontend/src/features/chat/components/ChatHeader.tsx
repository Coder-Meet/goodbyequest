import type { ReactNode } from "react";
import { AddIcon } from "@/components/common/icons";
import { StatusMark } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { limits } from "@/content/limits";
import { FEW_MESSAGES_LEFT, MessagesLeft } from "@/features/ai-kit";
import { formatDayDate } from "../lib/titles";

interface ChatHeaderProps {
  /** The thread's title, or "New chat". */
  title: string;
  /** The day the thread started; null for a new chat. */
  startedOn: Date | null;
  /** User messages left in the open thread (CH-24). */
  messagesLeft: number | null;
  budgetSpent: boolean;
  /** Delete chat is offered for an open thread with messages and no answer on its way (CH-31). */
  onDelete: (() => void) | null;
  /** Where the rail cannot hold the chat list (phones, the icons-only rail): Chats and New chat here. */
  history: { onOpen: () => void; onNewChat: () => void } | null;
}

/** "$5.00 of $5.00 AI budget used", in the error colour with the Full mark. */
function BudgetUsed() {
  const budget = `$${limits.aiSpendUsd.toFixed(2)}`;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-small text-destructive">
      <StatusMark tone="full" />
      <span>
        <span className="font-mono tabular">{budget}</span> of <span className="font-mono tabular">{budget}</span> AI budget used
      </span>
    </span>
  );
}

function Status({ messagesLeft, budgetSpent }: Pick<ChatHeaderProps, "messagesLeft" | "budgetSpent">): ReactNode {
  if (budgetSpent) return <BudgetUsed />;
  if (messagesLeft === null) return null;
  // On a phone the count shows only once it is a warning, where the head has room for little else.
  const plain = messagesLeft > FEW_MESSAGES_LEFT;
  return <MessagesLeft remaining={messagesLeft} limit={limits.chatMessagesPerThread} className={plain ? "max-tablet:hidden" : undefined} />;
}

/**
 * The chat's page head (spec f, AI Chat): the conversation's title at title-3 and the day it started,
 * what is left of it, and Delete chat; sticky on every width. Where the rail does not show the chat
 * list, "Chats" and "+" take its place.
 */
export function ChatHeader({ title, startedOn, messagesLeft, budgetSpent, onDelete, history }: ChatHeaderProps) {
  return (
    <header className="sticky top-0 z-[15] flex min-h-page-head items-center justify-between gap-4 border-b border-border bg-background px-margin max-tablet:min-h-12 max-tablet:gap-2 max-tablet:py-1.5">
      <div className="flex min-w-0 flex-1 items-baseline gap-3">
        {/* Every /app page's h1 is its name, as the phone header prints it; the conversation's title follows. */}
        <h1 className="sr-only">AI Chat</h1>
        <h2 className="min-w-0 max-w-[52ch] truncate text-title-3 font-semibold">{title}</h2>
        {startedOn !== null && <span className="shrink-0 text-small text-muted-foreground max-tablet:hidden">{formatDayDate(startedOn)}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-3 max-tablet:gap-1">
        <Status messagesLeft={messagesLeft} budgetSpent={budgetSpent} />
        {onDelete !== null && (
          <Button variant="link" onClick={onDelete} className="max-tablet:hidden">
            Delete chat
          </Button>
        )}
        {history !== null && (
          <>
            {/* Text-wide as drawn; the link's invisible hit area takes its target to 44px sideways. */}
            <Button variant="link" onClick={history.onOpen} aria-haspopup="dialog" className="max-tablet:min-h-11">
              Chats
            </Button>
            <Button variant="ghost" size="icon" onClick={history.onNewChat} aria-label="New chat">
              <AddIcon />
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
