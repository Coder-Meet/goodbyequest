import { useEffect, useRef, useState } from "react";
import type { ConversationItem, PendingQuestion } from "./lib/conversation";

const ANSWERED = "The advisor answered.";

function newestAnswer(items: readonly ConversationItem[]): number | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "advisor") return item.message.id;
  }
  return null;
}

/**
 * What a screen reader is told when the wait in this conversation ends with an answer. The wait
 * itself is announced by the waiting line, and a failure by its row; the answer is not printed in
 * a live region, so opening a thread does not read the whole conversation out.
 */
export function useAnswerAnnouncement({ items, waitingOn }: { items: readonly ConversationItem[]; waitingOn: PendingQuestion | null }): string {
  const [announcement, setAnnouncement] = useState("");
  const answer = newestAnswer(items);
  // The newest answer when the wait began; undefined while nothing is awaited.
  const before = useRef<number | null | undefined>(undefined);
  const waiting = waitingOn !== null;
  useEffect(() => {
    if (waiting) {
      if (before.current === undefined) before.current = answer;
      setAnnouncement("");
      return;
    }
    if (before.current !== undefined && answer !== null && answer !== before.current) setAnnouncement(ANSWERED);
    before.current = undefined;
  }, [waiting, answer]);
  return announcement;
}
