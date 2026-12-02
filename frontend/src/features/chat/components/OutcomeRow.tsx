import { AiFailureRow, ErrorRow, LimitRow, UnreadReplyNote, WarmUpRow } from "@/features/ai-kit";
import type { ChatOutcome } from "../state/chatSession";

interface OutcomeRowProps {
  outcome: ChatOutcome;
  /** Files back in the box with the message. */
  fileCount: number;
  /** Sends what is in the box again. */
  onRetry: () => void;
  retrying: boolean;
}

/**
 * The row under a conversation when its last message got no answer (CH-19 to CH-25): never an
 * advisor message reading "Error", always with what to do next. The message itself is back in the
 * box below it.
 */
export function OutcomeRow({ outcome, fileCount, onRetry, retrying }: OutcomeRowProps) {
  switch (outcome.kind) {
    case "failed":
      // A limit's own sentence; the box below it says what to do (CH-19).
      if (outcome.failure.kind === "limit") return <LimitRow message={outcome.failure.message} />;
      return <AiFailureRow failure={outcome.failure} assistant="chat" fileCount={fileCount} onRetry={onRetry} retrying={retrying} />;
    case "turnFailed":
      return <AiFailureRow failure={outcome.failure} assistant="chat" fileCount={fileCount} onRetry={onRetry} retrying={retrying} />;
    case "unread":
      return <UnreadReplyNote assistant="chat" />;
    case "warmingUp":
      return <WarmUpRow onSendAgain={onRetry} sending={retrying} />;
    case "unanswered":
      return (
        <ErrorRow
          message="No answer came for that question while the page reloaded."
          detail="Your message is back in the box below."
          action={{ label: "Retry", icon: "retry", onClick: onRetry, pending: retrying }}
        />
      );
    case "unsent":
      return (
        <ErrorRow
          tone="notice"
          message="Your last message didn’t go: the page reloaded first."
          detail="It is back in the box below."
          action={{ label: "Send again", icon: "send", onClick: onRetry, pending: retrying }}
        />
      );
  }
}

/** The thread asked for does not exist (CH-04, CH-30): said once, in the new chat that replaces it. */
export function MissingThreadNotice() {
  return <ErrorRow tone="notice" message="That chat isn’t here any more, so this is a new one." detail="It may have been deleted, or the link is wrong." />;
}
