import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, useDeleteScheduleAiThread, useFailureWhileRetrying } from "@/api";
import { DeleteIcon } from "@/components/common/icons";
import { ConfirmDialog } from "@/components/states/ConfirmDialog";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingLine } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import type { ScheduleAiThreadSummary } from "@/domain/scheduleAi";
import { cn } from "@/lib/cn";
import { formatClock, formatDate, plural } from "@/lib/format";
import { notify } from "@/lib/notify";

export interface AiHistoryProps {
  scheduleId: number;
  scheduleName: string;
  threads: UseQueryResult<ScheduleAiThreadSummary[], ApiError>;
  currentThreadId: number | null;
  onOpen: (threadId: number) => void;
  /** The open conversation was deleted: the panel starts a new one (AI-12). */
  onDeletedCurrent: () => void;
}

/** "24 Nov, 15:22 · 4 messages": every thread has the same title today, so the time tells them apart. */
function when(thread: ScheduleAiThreadSummary): string {
  const date = thread.createdAt === null ? null : `${formatDate(thread.createdAt, "dayMonth")}, ${formatClock(thread.createdAt)}`;
  return [date, plural(thread.messageCount, "message"), thread.isLocked ? "read-only" : null].filter((part): part is string => part !== null).join(" · ");
}

/**
 * This schedule's conversations (AI-10 to AI-12, AI-20): each row opens its thread, which the next
 * message continues; the open one is marked; Delete is a visible button of its own that asks first.
 */
export function AiHistory({ scheduleId, scheduleName, threads, currentThreadId, onOpen, onDeletedCurrent }: AiHistoryProps) {
  const remove = useDeleteScheduleAiThread();
  const [confirming, setConfirming] = useState<ScheduleAiThreadSummary | null>(null);
  const { failure, retrying } = useFailureWhileRetrying(threads);

  if (failure !== null) return <ErrorState message="Your conversations didn’t load." onRetry={() => void threads.refetch()} retrying={retrying} />;
  if (threads.data === undefined) return <LoadingLine>Loading conversations…</LoadingLine>;

  return (
    <div className="grid gap-2">
      <h3 className="text-ui font-semibold">Conversations about {scheduleName}</h3>
      {threads.data.length === 0 ? (
        <p className="text-small text-muted-foreground">No chat history yet for this schedule.</p>
      ) : (
        <ul className="border-t-2 border-ink">
          {threads.data.map((thread) => {
            const current = thread.id === currentThreadId;
            return (
              <li key={thread.id} className={cn("flex items-center gap-1 border-b border-border", current && "bg-primary-tint shadow-[inset_2px_0_0_hsl(var(--ring))]")}>
                <button
                  type="button"
                  className="grid min-h-11 min-w-0 flex-1 content-center px-2 py-1.5 text-left ui-hover:bg-muted"
                  aria-current={current || undefined}
                  onClick={() => onOpen(thread.id)}
                >
                  <span className="truncate text-ui">{thread.title ?? `Schedule AI — ${scheduleName}`}</span>
                  <span className="text-small text-muted-foreground">
                    {when(thread)}
                    {current && " · open now"}
                  </span>
                </button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete the conversation from ${when(thread)}`} onClick={() => setConfirming(thread)}>
                  <DeleteIcon size={16} />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {confirming !== null && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirming(null)}
          title="Delete this conversation?"
          confirmLabel="Delete conversation"
          pendingLabel="Deleting…"
          cancelLabel="Keep it"
          onConfirm={async () => {
            try {
              await remove.mutateAsync({ scheduleId, threadId: confirming.id });
            } catch (error) {
              notify.error("Couldn’t delete the conversation. It is still in the list.");
              throw error;
            }
            notify.success("Conversation deleted.");
            if (confirming.id === currentThreadId) onDeletedCurrent();
          }}
        >
          <p className="text-ui text-foreground">Its messages go, and its proposals with them. {scheduleName} itself is not touched.</p>
          <p className="text-small">This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
