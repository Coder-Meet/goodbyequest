import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/format";
import { AttachmentChip } from "../composer/AttachmentChip";

/**
 * The conversation is printed, not bubbled (spec e, Message; do-not list: no chat bubbles). A
 * student's turn opens with a hairline and the key "YOU · 10:21"; the reply opens with the 2px ink
 * rule and "ADVISOR 10:23". `compact` is the Schedule AI panel's 14/20.
 *
 * Both are one `minmax(0, 1fr)` column, and what the student typed may break inside a word: a pasted
 * link or any long unbroken word would otherwise size the turn, and with it the page, past the
 * phone's edge (G-23).
 */

export type TurnSize = "default" | "compact";

function Time({ at }: { at: Date }) {
  return (
    <time dateTime={at.toISOString()} className="tabular">
      {formatClock(at)}
    </time>
  );
}

export interface StudentTurnProps {
  text: string;
  time?: Date | null;
  /** Names of the files sent with it (CH-34: sent messages show their attachment chips). */
  attachments?: readonly string[];
  size?: TurnSize;
  className?: string;
}

export function StudentTurn({ text, time = null, attachments = [], size = "default", className }: StudentTurnProps) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-1 border-t border-border pt-2", size === "compact" ? "text-ui" : "text-body", className)}>
      <p className="type-label">
        You
        {time !== null && (
          <>
            {" · "}
            <Time at={time} />
          </>
        )}
      </p>
      {text !== "" && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>}
      {attachments.length > 0 && (
        <ul aria-label="Attached files" className="flex flex-wrap gap-2 pt-1">
          {attachments.map((name, index) => (
            <li key={`${index}-${name}`} className="max-w-full">
              <AttachmentChip name={name} status="sent" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface AdvisorReplyProps {
  /** "Advisor" in chat, "Schedule AI" in the panel. */
  speaker: string;
  time?: Date | null;
  size?: TurnSize;
  /** The reply's parts, in order: its text, the tool lines, chips, a proposal card. */
  children: ReactNode;
  className?: string;
}

export function AdvisorReply({ speaker, time = null, size = "default", children, className }: AdvisorReplyProps) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3 border-t-2 border-ink pt-2", size === "compact" ? "text-ui" : "text-body", className)}>
      <p className="type-label">
        {speaker}
        {time !== null && (
          <>
            {" "}
            <Time at={time} />
          </>
        )}
      </p>
      {children}
    </div>
  );
}
