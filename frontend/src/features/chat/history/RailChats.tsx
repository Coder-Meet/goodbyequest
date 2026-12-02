import { Link } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { type ApiError, useFailureWhileRetrying } from "@/api";
import { routes } from "@/app/routes";
import { railSubItemClassName, RailSubList } from "@/components/common/Rail";
import { AddIcon } from "@/components/common/icons";
import { Stepper } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { limits } from "@/content/limits";
import type { ChatThreadSummary } from "@/domain/chat";
import { cn } from "@/lib/cn";
import { RailChatHistory } from "@/shell/RailChatHistory";
import { displayTitle } from "../lib/titles";

/** Recent chats listed in the rail; the rest are in All chats. */
const RAIL_RECENT = 6;

interface RailChatsProps {
  threads: UseQueryResult<ChatThreadSummary[], ApiError>;
  openThreadId: number | null;
  onNewChat: () => void;
  onOpenAll: () => void;
}

/**
 * The chat list under AI Chat in the rail (spec e, rail; f, AI Chat): New chat, the six most recent
 * chats with the open one marked, and All chats with the count against the limit. While the list
 * loads it says so; when it fails it says so with Retry, and that the open chat still works
 * (map 5.10; BUG-11). Drawn only where the rail shows labels (from 1200px).
 */
export function RailChats({ threads, openThreadId, onNewChat, onOpenAll }: RailChatsProps) {
  const list = threads.data;
  // A failure stays, its Retry busy, until the retry settles (lead ruling 13g).
  const { failure, retrying } = useFailureWhileRetrying(threads);
  return (
    <RailChatHistory>
      <RailSubList label="Chats">
        <li>
          <button type="button" onClick={onNewChat} className={cn(railSubItemClassName, "gap-1.5 font-medium text-foreground")}>
            <AddIcon size={16} />
            New chat
          </button>
        </li>
        {list === undefined && failure === null && (
          <li className="grid gap-2 pb-1 pr-4 pt-2">
            <Skeleton className="w-[70%]" />
            <Skeleton className="w-[52%]" />
            <p role="status" className="flex items-center gap-1.5 pt-1 text-small text-muted-foreground">
              <Stepper />
              Loading chats…
            </p>
          </li>
        )}
        {list === undefined && failure !== null && (
          <li className="pb-1 pr-4 pt-1.5 text-small">
            {/* The alert sits inside the item: a list may hold only list items (axe "list"). */}
            <div role="alert" className="grid gap-0.5">
              <p>
                Couldn’t load your chats.{" "}
                <Button variant="link" onClick={() => void threads.refetch()} pending={retrying} className="text-small">
                  Retry
                </Button>
              </p>
              <p className="text-muted-foreground">The open chat still works.</p>
            </div>
          </li>
        )}
        {list?.length === 0 && <li className="pr-4 pt-1.5 text-small text-muted-foreground">No recent chats</li>}
        {list?.slice(0, RAIL_RECENT).map((thread) => (
          <li key={thread.id}>
            <Link to={routes.chatThread(thread.id)} aria-current={thread.id === openThreadId ? "page" : undefined} className={railSubItemClassName}>
              <span>{displayTitle(thread)}</span>
            </Link>
          </li>
        ))}
        {list !== undefined && list.length > 0 && (
          <li>
            <button type="button" onClick={onOpenAll} aria-haspopup="dialog" className={cn(railSubItemClassName, "text-small text-subtle")}>
              <span>
                All chats · <span className="font-mono tabular">{list.length}</span> of <span className="font-mono tabular">{limits.chatThreads}</span>
              </span>
            </button>
          </li>
        )}
      </RailSubList>
    </RailChatHistory>
  );
}
