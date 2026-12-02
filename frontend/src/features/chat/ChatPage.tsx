import { useRef, useState } from "react";
import { useDocumentTitle } from "@/app/useDocumentTitle";
import { cn } from "@/lib/cn";
import { DropOverlay, draftAfterFailure } from "@/features/ai-kit";
import { PageOfflineStrip } from "@/shell/PageOfflineStrip";
import { useRailShowsChatHistory } from "@/shell/RailChatHistory";
import { ChatFoot } from "./components/ChatFoot";
import { ChatHeader } from "./components/ChatHeader";
import { Conversation } from "./components/Conversation";
import { useChatController } from "./controller/useChatController";
import { ChatsDialog } from "./history/ChatsDialog";
import { DeleteChatDialog, type DeleteTarget } from "./history/DeleteChatDialog";
import { RailChats } from "./history/RailChats";
import { chatHeading } from "./lib/heading";
import { useAnswerAnnouncement } from "./useAnswerAnnouncement";
import { useConversationScroll } from "./useConversationScroll";

/**
 * AI Chat (`/app/chat`, `/app/chat/:threadId`; map 2.13, spec f): the conversation at up to 760px
 * with its sticky composer, the chat list under AI Chat in the rail (or behind "Chats" where the
 * rail has no room), all chats in a dialog or a phone sheet, and deleting with a confirmation.
 */
export function Component() {
  const chat = useChatController();
  const { view, thread, composer } = chat;
  const railShowsHistory = useRailShowsChatHistory();
  const [chatsOpen, setChatsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const heading = chatHeading(view, thread.data, chat.threads.data);
  useDocumentTitle(view.kind === "thread" ? heading.documentTitle : null);
  const announcement = useAnswerAnnouncement(chat);

  const openThreadId = view.kind === "thread" ? view.threadId : null;
  // A new chat with nothing asked yet is read from its top, missing-thread notice included (CH-04).
  const nothingAsked = view.kind === "new" && chat.waitingOn === null && chat.outcome === null;
  const welcomeAlone = nothingAsked && !chat.missingThread;
  useConversationScroll(root, {
    grew: `${chat.items.length}:${chat.outcome?.kind ?? ""}`,
    opened: `${chat.conversation ?? ""}:${thread.data === undefined ? "loading" : "loaded"}`,
    follow: !nothingAsked,
  });
  const canDelete = openThreadId !== null && chat.waitingOn === null && (thread.data?.messages.length ?? 0) > 0;
  const startNewChat = () => chat.startNewChat();

  const askAgain = (request: string) => {
    composer.setDraft(draftAfterFailure(composer.draft, request));
    textarea.current?.focus();
  };

  return (
    <div ref={root} {...composer.attachments.dropZone.props} className="relative flex min-h-full flex-col">
      <ChatHeader
        title={heading.title}
        startedOn={heading.startedOn}
        messagesLeft={chat.messagesLeft}
        budgetSpent={chat.budgetSpent}
        onDelete={canDelete ? () => setDeleteTarget({ id: openThreadId, title: heading.title }) : null}
        history={railShowsHistory ? null : { onOpen: () => setChatsOpen(true), onNewChat: startNewChat }}
      />
      <PageOfflineStrip showing="chats" dataUpdatedAt={thread.dataUpdatedAt} className="max-tablet:top-12" />
      <div className="pointer-events-none sticky top-0 z-20 h-0">
        <DropOverlay visible={composer.attachments.dropZone.isDragging} className="bottom-auto h-[calc(100dvh-112px)] tablet:h-dvh" />
      </div>
      <section aria-label="Conversation" className="flex flex-1 flex-col px-margin pt-2">
        {/* Whatever scrolls into view (a focused chip, a link) stops clear of the sticky head and box. */}
        <div
          className={cn(
            "grid max-w-[760px] flex-1 grid-cols-[minmax(0,1fr)] gap-[22px] pb-7 [&_*]:scroll-mb-[136px] [&_*]:scroll-mt-[72px] max-tablet:[&_*]:scroll-mb-[196px]",
            // The welcome alone spreads over the height above the box, as drawn; anything else stacks from the top.
            !welcomeAlone && "auto-rows-max",
          )}
        >
          <Conversation chat={chat} onPrompt={(prompt) => void composer.submit({ text: prompt, attachments: composer.attachments.items })} onAskAgain={askAgain} />
        </div>
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {view.kind !== "resolving" && (
          <ChatFoot
            composer={composer}
            lock={chat.lock}
            onStartNewChat={() => chat.startNewChat({ carryDraft: true })}
            onOpenChats={() => setChatsOpen(true)}
            textareaRef={textarea}
          />
        )}
      </section>
      {railShowsHistory && (
        <RailChats threads={chat.threads} openThreadId={openThreadId} onNewChat={startNewChat} onOpenAll={() => setChatsOpen(true)} />
      )}
      <ChatsDialog
        open={chatsOpen}
        onOpenChange={setChatsOpen}
        threads={chat.threads}
        openThreadId={openThreadId}
        waitingThreadId={chat.waitingThreadId}
        onDelete={setDeleteTarget}
        onNewChat={startNewChat}
      />
      <DeleteChatDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} onDeleted={chat.forgetThread} />
    </div>
  );
}
