import { useFailureWhileRetrying, userMessage } from "@/api";
import { ErrorState } from "@/components/states/ErrorState";
import { ConversationSkeleton, UnansweredTurnRow } from "@/features/ai-kit";
import type { ChatController } from "../controller/useChatController";
import { AdvisorMessage, PendingTurn, StudentMessage } from "./Messages";
import { MissingThreadNotice, OutcomeRow } from "./OutcomeRow";
import { Welcome } from "./Welcome";

interface ConversationProps {
  chat: ChatController;
  onPrompt: (prompt: string) => void;
  onAskAgain: (request: string) => void;
}

function Items({ chat, onAskAgain }: Pick<ConversationProps, "chat" | "onAskAgain">) {
  return chat.items.map((item) => {
    switch (item.kind) {
      case "day":
        return (
          <p key={item.key} className="flex items-center gap-3 pt-4 text-small text-subtle after:flex-1 after:border-t after:border-border">
            {item.label}
          </p>
        );
      case "student":
        return <StudentMessage key={item.key} message={item.message} replyId={item.replyId} />;
      case "advisor":
        return <AdvisorMessage key={item.key} message={item.message} onAskAgain={onAskAgain} />;
      case "unanswered": {
        const { question } = item;
        return <UnansweredTurnRow key={item.key} reason={item.reason} assistant="chat" onAskAgain={question === null ? undefined : () => onAskAgain(question)} />;
      }
      case "pending":
        return <PendingTurn key={item.key} question={item.question} showText={item.showText} />;
    }
  });
}

/**
 * The conversation column (spec f, AI Chat; map 5.10 Chat): the welcome and quick prompts in a new
 * chat, a still conversation while a thread loads (never the previous thread's messages, CH-29),
 * the thread's error with Retry, its messages and the question on its way, then the row for a
 * message that got no answer.
 */
export function Conversation({ chat, onPrompt, onAskAgain }: ConversationProps) {
  const { view, thread, outcome, composer } = chat;
  const threadLoad = useFailureWhileRetrying(thread);
  const outcomeRow = outcome !== null && (
    <OutcomeRow outcome={outcome} fileCount={composer.attachments.items.length} onRetry={() => void composer.sendBox()} retrying={composer.busy} />
  );

  if (view.kind === "resolving") return <ConversationSkeleton speaker="Advisor" />;

  if (view.kind === "new") {
    return (
      <>
        {chat.missingThread && <MissingThreadNotice />}
        {chat.waitingOn === null && <Welcome onPrompt={onPrompt} disabled={!composer.canSend} />}
        <Items chat={chat} onAskAgain={onAskAgain} />
        {outcomeRow}
      </>
    );
  }

  if (thread.data === undefined) {
    if (threadLoad.failure !== null && threadLoad.failure.kind !== "not_found") {
      return (
        <ErrorState
          message={`Failed to load chat history. ${userMessage(threadLoad.failure)}`}
          onRetry={() => void thread.refetch()}
          retrying={threadLoad.retrying}
          className="border-t-2 border-t-ink"
        />
      );
    }
    return <ConversationSkeleton speaker="Advisor" />;
  }

  return (
    <>
      {thread.data.messages.length === 0 && chat.waitingOn === null && (
        <p className="border-t border-border pt-2 text-ui text-muted-foreground">No messages in this chat yet. Ask something below.</p>
      )}
      <Items chat={chat} onAskAgain={onAskAgain} />
      {outcomeRow}
    </>
  );
}
