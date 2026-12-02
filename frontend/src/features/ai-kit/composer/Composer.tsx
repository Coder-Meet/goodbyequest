import { type KeyboardEvent, type Ref, useId, useLayoutEffect, useMemo, useRef } from "react";
import { StatusMark } from "@/components/common/StatusBadge";
import { limits } from "@/content/limits";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { mergeRefs } from "@/lib/mergeRefs";
import type { AttachmentsController } from "../attachments/useAttachments";
import { AttachmentChip } from "./AttachmentChip";
import { CharCounter } from "./CharCounter";
import { SendButton } from "./SendButton";

/** The phone shell's breakpoint (spec d.4). */
const PHONE = "(max-width: 767px)";

/** Six lines of 24px plus the box's padding: the composer grows to this, then scrolls. */
const MAX_TEXT_HEIGHT = 6 * 24 + 16;

export interface ComposerProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Called by Enter or the Send button, only while sending is possible. */
  onSend: () => void;
  placeholder: string;
  /** A shorter placeholder under 768px ("Ask a question"), where the long one would be cut. */
  phonePlaceholder?: string;
  /** The line under the box when nothing else needs saying ("Answers can be wrong; …"). */
  note: string;
  /**
   * Why Send is off, shown in place of the note: a reply on its way, files uploading, the thread
   * still loading. The box stays editable (CH-15).
   */
  sendOffReason?: string | null;
  /** The message's files. Without it there is no Attach and nothing can be pasted or dropped. */
  attachments?: AttachmentsController;
  /** Upload progress by attachment id, from `useSendWithUploads`. */
  uploads?: Readonly<Record<string, "uploading" | "uploaded">>;
  /** The text box's accessible name. */
  label?: string;
  maxLength?: number;
  textareaRef?: Ref<HTMLTextAreaElement>;
  className?: string;
}

/** Whether a message with this text and these files can be sent at all (CH-05, AI-03). */
export function hasContent(text: string, attachmentCount: number): boolean {
  return text.trim() !== "" || attachmentCount > 0;
}

/** Said in the note while the box holds more than one message can (a failed message put back ahead of newer typing). */
const tooLongReason = (over: number) => `${over} ${over === 1 ? "character" : "characters"} too long to send. Shorten it to send.`;

/**
 * The message box (spec e, Composer; CH-05 to CH-07, AI-03, AI-04): one 48px line at rest that grows
 * to six lines, Attach and Send on the line, the queued files above it and one 12px note under it.
 * Enter sends, Shift+Enter adds a line. The focus ring goes round the whole box.
 */
export function Composer({
  value,
  onValueChange,
  onSend,
  placeholder,
  phonePlaceholder,
  note,
  sendOffReason = null,
  attachments,
  uploads = {},
  label = "Message",
  maxLength = limits.messageChars,
  textareaRef,
  className,
}: ComposerProps) {
  const textId = useId();
  const noteId = useId();
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = useMemo(() => mergeRefs(ownRef, textareaRef), [textareaRef]);
  const items = attachments?.items ?? [];
  const rejections = attachments?.rejections ?? [];
  const busy = sendOffReason !== null;
  const over = value.length - maxLength;
  const canSend = !busy && over <= 0 && hasContent(value, items.length);
  const onPhone = useMediaQuery(PHONE);

  useLayoutEffect(() => {
    const box = ownRef.current;
    if (box === null) return;
    box.style.height = "auto";
    // jsdom measures nothing; a real browser always has a height for a rendered box.
    if (box.scrollHeight > 0) box.style.height = `${Math.min(box.scrollHeight, MAX_TEXT_HEIGHT)}px`;
  }, [value]);

  const send = () => {
    if (canSend) onSend();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // While an input method is composing (Japanese, Chinese), Enter confirms the word.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onPaste={attachments?.onPaste}
      className={cn(
        "grid grid-cols-[auto_minmax(0,1fr)_auto] items-end border border-input bg-card p-[3px]",
        "has-[textarea:focus-visible]:outline has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring",
        className,
      )}
    >
      {(items.length > 0 || rejections.length > 0) && (
        <div role="group" aria-label="Attached files" className="col-span-full flex flex-wrap items-center gap-2 px-1.5 pb-1 pt-1.5">
          {items.map((item) => {
            const upload = uploads[item.id];
            // A file of the message being sent stays put; one added since, or one back after a failed send, can go.
            const removable = upload === undefined || !busy;
            return (
              <AttachmentChip
                key={item.id}
                name={item.name}
                status={upload ?? "queued"}
                onRemove={removable ? () => attachments?.remove(item.id) : undefined}
              />
            );
          })}
          {rejections.map((sentence) => (
            <p key={sentence} role="alert" className="flex items-baseline gap-2 px-1.5 text-small">
              <StatusMark tone="full" className="self-center" />
              {sentence}
            </p>
          ))}
        </div>
      )}
      {attachments !== undefined && (
        <>
          <button
            type="button"
            onClick={attachments.openPicker}
            className="h-10 px-2.5 text-ui font-medium text-muted-foreground transition-colors duration-fast ui-hover:text-link max-tablet:h-11"
          >
            Attach
          </button>
          <input {...attachments.inputProps} />
        </>
      )}
      <label htmlFor={textId} className="sr-only">
        {label}
      </label>
      <textarea
        id={textId}
        ref={ref}
        rows={1}
        value={value}
        maxLength={maxLength}
        placeholder={onPhone && phonePlaceholder !== undefined ? phonePlaceholder : placeholder}
        aria-describedby={noteId}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={onKeyDown}
        className={cn(
          "min-h-10 w-full resize-none overflow-y-auto border-0 bg-transparent px-2.5 py-2 text-body leading-6 text-foreground placeholder:text-subtle focus-visible:outline-none",
          // The hint is one line whatever it names ("Ask about <a 60-character schedule name>"): it
          // ends in an ellipsis instead of growing the empty box to four lines. Chrome draws a
          // placeholder's ellipsis only from the box's own text-overflow, so the box has it while the
          // hint shows (typed text wraps, so it never applies to that).
          "placeholder:truncate placeholder-shown:text-ellipsis",
          "max-h-40 max-tablet:min-h-11",
          attachments === undefined && "col-span-2",
        )}
      />
      <SendButton disabled={!canSend} describedBy={busy || over > 0 ? noteId : undefined} className="max-tablet:size-11" />
      <p id={noteId} className="col-span-full px-2.5 pb-1 text-small text-muted-foreground">
        {busy ? (
          sendOffReason
        ) : over > 0 ? (
          <>
            <span className="text-destructive">{tooLongReason(over)}</span> <CharCounter length={value.length} max={maxLength} />
          </>
        ) : (
          <>
            {note}
            {value.length > 0 && (
              <>
                {" "}
                <CharCounter length={value.length} max={maxLength} />
              </>
            )}
          </>
        )}
      </p>
    </form>
  );
}
