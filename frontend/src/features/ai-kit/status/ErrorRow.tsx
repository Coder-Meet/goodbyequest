import { StatusMark } from "@/components/common/StatusBadge";
import { RefreshIcon, SendIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { limits } from "@/content/limits";
import { saysItStoppedEarly, type UnansweredReason } from "@/domain/aiTurn";
import { cn } from "@/lib/cn";
import { type Assistant, yourDraft } from "../copy";
import type { AiFailure } from "../send/aiFailure";
import { AiText } from "../text/AiText";

interface ErrorRowAction {
  label: string;
  icon: "retry" | "send";
  onClick: () => void;
  pending?: boolean;
}

export interface ErrorRowProps {
  /** `error`: a Full mark, announced at once. `notice`: the dashed mark of something temporary (warm-up). */
  tone?: "error" | "notice";
  message: string;
  /** What still holds, under the line: "Your message is back in the box below." */
  detail?: string;
  action?: ErrorRowAction;
  /**
   * Whether the row is news, read out when it appears (the default). A row printed in a past
   * conversation is not: opening a thread must not read its history out.
   */
  announce?: boolean;
  className?: string;
}

/**
 * A line in the conversation that is not a message (spec e, Message; prototype `.cnote`): an error
 * with Retry, the warm-up notice, a limit. Opened by the 2px ink rule on the card ground. Errors
 * are never printed as an AI message reading "Error: …" (CH-23, AI-18).
 */
export function ErrorRow({ tone = "error", message, detail, action, announce = true, className }: ErrorRowProps) {
  const Icon = action?.icon === "send" ? SendIcon : RefreshIcon;
  const role = announce ? (tone === "error" ? "alert" : "status") : undefined;
  return (
    <div role={role} className={cn("border-t-2 border-ink bg-card", className)}>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-ui text-foreground">
        <StatusMark tone={tone === "error" ? "full" : "unknown"} />
        <p className="min-w-0 flex-1 basis-40">
          <AiText text={message} />
        </p>
        {action !== undefined && (
          <Button variant="secondary" size="sm" onClick={action.onClick} pending={action.pending} className="ml-auto">
            {action.pending !== true && <Icon size={16} />}
            {action.label}
          </Button>
        )}
      </div>
      {detail !== undefined && <p className="pb-2.5 pl-[33px] pr-3 text-small text-muted-foreground">{detail}</p>}
    </div>
  );
}

export interface AiFailureRowProps {
  failure: AiFailure;
  assistant: Assistant;
  /** The schedule Schedule AI was asked about ("Plan A"). */
  scheduleName?: string;
  /** How many files went with the message; they are back in the box too. */
  fileCount?: number;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

interface FailureWords {
  message: string;
  detail: string;
  canRetry: boolean;
}

/** The copy deck's timeout line (chat.html#timeout). */
const TIMED_OUT = "That query was a bit complex and timed out. Try breaking it into smaller questions.";

/** The words for a failed AI request (CH-19 to CH-22, AI-17 to AI-19; the copy deck's error lines). */
export function failureWords(failure: AiFailure, assistant: Assistant, { scheduleName = "Your schedule", fileCount = 0 } = {}): FailureWords {
  const back = `${yourDraft(assistant, fileCount)} ${fileCount === 0 ? "is" : "are"} back in the box below.`;
  switch (failure.kind) {
    case "limit":
      // The server's own sentence: it says which limit and what to do (CH-19, AI-17).
      return { message: failure.message, detail: "", canRetry: false };
    case "rateLimited":
      return { message: "You’re sending messages too quickly. Please wait a moment.", detail: back, canRetry: true };
    case "timeout":
      return assistant === "chat"
        ? { message: TIMED_OUT, detail: "We checked the thread for a late reply first. There wasn’t one.", canRetry: true }
        : { message: "Schedule AI couldn’t answer that one.", detail: `${back} ${scheduleName} is unchanged.`, canRetry: true };
    case "deadline":
      // The server said so itself, so there was no late reply to look for.
      return assistant === "chat"
        ? { message: TIMED_OUT, detail: back, canRetry: true }
        : { message: "Schedule AI couldn’t answer that one.", detail: `${back} ${scheduleName} is unchanged.`, canRetry: true };
    case "unavailable":
      return assistant === "chat"
        ? { message: "The advisor couldn’t answer that one.", detail: back, canRetry: true }
        : {
            message: "Schedule AI is unavailable right now.",
            detail: `${back} ${scheduleName}, its conflicts, walks and the export work without it.`,
            canRetry: true,
          };
    case "error":
      return assistant === "chat"
        ? { message: "The advisor couldn’t answer that one.", detail: back, canRetry: true }
        : { message: "Schedule AI couldn’t answer that one.", detail: `${back} ${scheduleName} is unchanged.`, canRetry: true };
  }
}

/** An `ErrorRow` worded for a failed AI request, with Retry where trying again can help. */
export function AiFailureRow({ failure, assistant, scheduleName, fileCount, onRetry, retrying, className }: AiFailureRowProps) {
  const words = failureWords(failure, assistant, { scheduleName, fileCount });
  return (
    <ErrorRow
      message={words.message}
      detail={words.detail === "" ? undefined : words.detail}
      action={words.canRetry && onRetry !== undefined ? { label: "Retry", icon: "retry", onClick: onRetry, pending: retrying } : undefined}
      className={className}
    />
  );
}

/**
 * The backend's warm-up reply (CH-25): a temporary notice, never saved as a message, with "Send
 * again" for the message that was put back in the box.
 */
export function WarmUpRow({ onSendAgain, sending, className }: { onSendAgain: () => void; sending?: boolean; className?: string }) {
  return (
    <ErrorRow
      tone="notice"
      message="The advisor is warming up after a restart. This usually takes 10 to 20 seconds."
      detail="Your message is back in the box below. It was not saved to the thread."
      action={{ label: "Send again", icon: "send", onClick: onSendAgain, pending: sending }}
      className={className}
    />
  );
}

/** The messages one conversation may hold, for copy: "this chat’s 15 messages". */
function messagesAllowed(assistant: Assistant): string {
  return assistant === "chat" ? `this chat’s ${limits.chatMessagesPerThread} messages` : `this conversation’s ${limits.scheduleAiMessagesPerThread} messages`;
}

/**
 * A stored turn the model did not answer (`status` "timeout" or "error"), printed where its reply
 * would be: the copy deck's error or timeout line, never the server's apology as an answer. It is
 * history, so it is not read out. The newest one can put its question back in the box.
 */
export function UnansweredTurnRow({ reason, assistant, onAskAgain, className }: { reason: UnansweredReason; assistant: Assistant; onAskAgain?: () => void; className?: string }) {
  const message = assistant === "scheduleAi" ? "Schedule AI couldn’t answer that one." : reason === "timeout" ? TIMED_OUT : "The advisor couldn’t answer that one.";
  const allowance = `It didn’t count toward ${messagesAllowed(assistant)}.`;
  return (
    <ErrorRow
      message={message}
      detail={allowance}
      announce={false}
      action={onAskAgain === undefined ? undefined : { label: "Ask again", icon: "retry", onClick: onAskAgain }}
      className={className}
    />
  );
}

/**
 * Under an answer the agent finished at its step limit (`status: "step_limit"`): the answer stands,
 * and this says it may not be whole. Nothing when the reply is the server's own sentence for a turn
 * that stopped before any answer, which says so itself.
 */
export function StoppedEarlyNote({ assistant, answer, className }: { assistant: Assistant; answer: string; className?: string }) {
  if (saysItStoppedEarly(answer)) return null;
  return (
    <p className={cn("flex items-baseline gap-2 text-small text-muted-foreground", className)}>
      <StatusMark tone="unknown" />
      <span>{assistant === "chat" ? "The advisor" : "Schedule AI"} stopped before finishing, so this answer may be incomplete. Asking about one course at a time helps.</span>
    </p>
  );
}

/**
 * A message the server took whose reply cannot be read here: neither its answer nor the
 * conversation, after a backend change both share. It was sent and stored, so nothing goes back in
 * the box and there is no Retry. Whether it was answered cannot be known: a turn the model could not
 * answer is stored too, and then asking again is right. So the note says what holds either way: the
 * message is saved, and if it went unanswered it cost none of the conversation's messages.
 */
export function UnreadReplyNote({ assistant, className }: { assistant: Assistant; className?: string }) {
  const who = assistant === "chat" ? "the advisor" : "Schedule AI";
  return (
    <ErrorRow
      tone="notice"
      message={`Your message was sent, but ${assistant === "chat" ? "the advisor’s" : "Schedule AI’s"} reply couldn’t be shown here.`}
      detail={`It is saved with the conversation. If ${who} couldn’t answer it, it didn’t count toward ${messagesAllowed(assistant)}, so you can ask again.`}
      className={className}
    />
  );
}
