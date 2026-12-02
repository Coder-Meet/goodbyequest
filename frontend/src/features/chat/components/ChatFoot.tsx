import type { Ref } from "react";
import { Composer, composerCopy, LimitNotice } from "@/features/ai-kit";
import type { ChatController } from "../controller/useChatController";

/**
 * The note under the box (CH-43). With files queued it says what the server keeps of them, in the
 * words of map 7.1 X2, for the kinds queued: the text of a PDF stays with the chat, an image does not.
 */
function noteFor(attachments: ChatController["composer"]["attachments"]): string {
  const kinds = new Set(attachments.items.map((item) => item.kind));
  if (kinds.size === 0) return composerCopy.chatNote;
  const pdf = kinds.has("pdf") ? [composerCopy.chatPdfNote, "Text from PDFs is kept with the chat until you delete it."] : [];
  const image = kinds.has("image") ? ["Images are not stored."] : [];
  return [...pdf, ...image].join(" ");
}

interface ChatFootProps {
  composer: ChatController["composer"];
  lock: ChatController["lock"];
  onStartNewChat: () => void;
  onOpenChats: () => void;
  textareaRef: Ref<HTMLTextAreaElement>;
}

/**
 * The bottom of the conversation, sticky at the foot of the shell's scrolling <main> (spec e,
 * Composer). On phones <main> already keeps its content clear of the tab bar with its own bottom
 * padding, which a sticky box respects, so no offset is added here. It holds the box,
 * or in its place the limit that stops it (CH-19, CH-24). A thread that just filled up keeps the
 * box's message and files for the new chat.
 */
export function ChatFoot({ composer, lock, onStartNewChat, onOpenChats, textareaRef }: ChatFootProps) {
  const { attachments } = composer;
  return (
    <div className="sticky bottom-0 z-[6] grid max-w-[760px] gap-2 bg-background pb-3.5 pt-2.5 before:pointer-events-none before:absolute before:inset-x-0 before:-top-4 before:h-4 before:bg-gradient-to-b before:from-transparent before:to-background">
      {lock === null ? (
        <Composer
          value={composer.draft}
          onValueChange={composer.setDraft}
          onSend={() => void composer.sendBox()}
          placeholder={composerCopy.chatPlaceholder}
          phonePlaceholder={composerCopy.chatPlaceholderPhone}
          note={noteFor(attachments)}
          sendOffReason={composer.sendOffReason}
          attachments={attachments}
          uploads={composer.uploads}
          textareaRef={textareaRef}
        />
      ) : (
        <LimitNotice
          limit={lock}
          assistant="chat"
          draftKept={lock === "threadMessages" ? { fileCount: attachments.items.length } : undefined}
          onStartNew={onStartNewChat}
          onOpenHistory={onOpenChats}
        />
      )}
    </div>
  );
}
