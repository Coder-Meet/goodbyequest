import { Link } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { type ApiError, useFailureWhileRetrying, userMessage } from "@/api";
import { routes } from "@/app/routes";
import { DeleteIcon } from "@/components/common/icons";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingLine } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChatThreadSummary } from "@/domain/chat";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { displayTitle, formatDayDate, matchesSearch } from "../lib/titles";

export interface ThreadListProps {
  threads: UseQueryResult<ChatThreadSummary[], ApiError>;
  query: string;
  onClearSearch: () => void;
  openThreadId: number | null;
  /** The thread waiting on an answer: it cannot be deleted until the answer is in. */
  waitingThreadId: number | null;
  onOpen: () => void;
  onDelete: (thread: { id: number; title: string }) => void;
}

function ThreadRow({ thread, current, deletable, onOpen, onDelete }: { thread: ChatThreadSummary; current: boolean; deletable: boolean } & Pick<ThreadListProps, "onOpen" | "onDelete">) {
  const title = displayTitle(thread);
  return (
    <li
      className={cn(
        "group grid grid-cols-[minmax(0,1fr)_auto] items-center border-b border-border transition-colors duration-fast ui-hover:bg-muted",
        current && "bg-primary-tint shadow-[inset_2px_0_0_hsl(var(--primary))] ui-hover:bg-primary-tint",
      )}
    >
      <Link
        to={routes.chatThread(thread.id)}
        aria-current={current ? "page" : undefined}
        onClick={onOpen}
        className="grid min-h-16 min-w-0 content-center gap-[3px] py-2.5 pl-4 pr-1 focus-visible:outline-offset-[-2px]"
      >
        <span className="line-clamp-2 font-medium leading-5 transition-colors duration-fast group-ui-hover:text-link">{title}</span>
        <span className="text-small text-muted-foreground">
          {thread.createdAt === null ? "Date unknown" : formatDayDate(thread.createdAt)} · <span className="font-mono tabular">{thread.messageCount}</span>{" "}
          {thread.messageCount === 1 ? "message" : "messages"}
          {!deletable && " · Waiting for a reply"}
        </span>
      </Link>
      {deletable && (
        <Button variant="ghost" size="icon-sm" className="mr-1.5 text-subtle group-ui-hover:text-muted-foreground" aria-label={`Delete chat: ${title}`} onClick={() => onDelete({ id: thread.id, title })}>
          <DeleteIcon />
        </Button>
      )}
    </li>
  );
}

/**
 * Every chat, newest first, filtered by the title search (CH-26 to CH-28, CH-31; spec f, AI Chat
 * `#hist-search`): rows open their chat and carry a visible delete. Loading, a failure with Retry,
 * no chats at all and no match are each said as such (BUG-11, BUG-67).
 */
export function ThreadList({ threads, query, onClearSearch, openThreadId, waitingThreadId, onOpen, onDelete }: ThreadListProps) {
  const { failure, retrying } = useFailureWhileRetrying(threads);
  if (threads.data === undefined) {
    if (failure !== null) {
      return <ErrorState message={`Couldn’t load your chats. ${userMessage(failure)}`} onRetry={() => void threads.refetch()} retrying={retrying} />;
    }
    return (
      <div className="grid gap-3 px-4 py-4">
        <div aria-hidden="true" className="grid gap-3">
          <Skeleton className="w-[70%]" />
          <Skeleton className="w-[52%]" />
          <Skeleton className="w-[64%]" />
        </div>
        <LoadingLine>Loading chats…</LoadingLine>
      </div>
    );
  }
  if (threads.data.length === 0) {
    return <EmptyState title="No recent chats.">Your first question starts one.</EmptyState>;
  }
  const shown = threads.data.filter((thread) => matchesSearch(displayTitle(thread), query));
  if (shown.length === 0) {
    return (
      <EmptyState
        title={`No chats match “${query.trim()}”.`}
        action={
          <Button variant="link" onClick={onClearSearch}>
            Clear search
          </Button>
        }
      >
        Search looks at chat titles only.
      </EmptyState>
    );
  }
  return (
    <ul aria-label={query.trim() === "" ? "All chats" : `${plural(shown.length, "chat")} matching “${query.trim()}”`}>
      {shown.map((thread) => (
        <ThreadRow
          key={thread.id}
          thread={thread}
          current={thread.id === openThreadId}
          deletable={thread.id !== waitingThreadId}
          onOpen={onOpen}
          onDelete={onDelete}
        />
      ))}
    </ul>
  );
}
