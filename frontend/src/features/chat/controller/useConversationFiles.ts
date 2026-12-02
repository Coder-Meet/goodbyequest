import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { Attachment, AttachmentsController } from "@/features/ai-kit";
import type { ConversationKey } from "../state/chatUiStore";

export interface ConversationFiles {
  /** Puts a failed message's files back with their conversation: in the box, or waiting for its return. */
  restoreTo: (key: ConversationKey, items: readonly Attachment[]) => void;
  /** These files went with their message: out of the box, and out of any conversation keeping them. */
  sent: (items: readonly Attachment[]) => void;
  /**
   * A conversation's files go where its draft goes (a full thread's message to a new chat, a new
   * chat's to the thread just made for it). From the conversation on screen, they go along with
   * the switch to `to` that follows.
   */
  move: (from: ConversationKey, to: ConversationKey) => void;
  /** A conversation's files are dropped (a fresh new chat, a deleted thread). */
  forget: (key: ConversationKey) => void;
}

/**
 * The files in the box belong to the conversation on screen, as its draft does (CH-45): switching
 * conversation keeps them with the one left and brings back the ones of the one opened, so a file
 * queued in one chat can never go out with another chat's question. Kept in memory for this page.
 */
export function useConversationFiles(attachments: AttachmentsController, conversation: ConversationKey | null): ConversationFiles {
  const { items, clear, restore } = attachments;
  const kept = useRef(new Map<ConversationKey, readonly Attachment[]>());
  const shown = useRef(conversation);
  const carrying = useRef<ConversationKey | null>(null);
  const boxItems = useRef(items);
  useLayoutEffect(() => {
    boxItems.current = items;
  });

  useLayoutEffect(() => {
    // While `/app/chat` decides (null), the conversation left is still the one the box belongs to.
    if (conversation === null || conversation === shown.current) return;
    const left = shown.current;
    shown.current = conversation;
    const carried = carrying.current === conversation;
    carrying.current = null;
    if (!carried) {
      if (left !== null && boxItems.current.length > 0) kept.current.set(left, boxItems.current);
      clear();
    }
    const back = kept.current.get(conversation);
    kept.current.delete(conversation);
    if (back !== undefined) restore(back);
  }, [conversation, clear, restore]);

  const restoreTo = useCallback(
    (key: ConversationKey, back: readonly Attachment[]) => {
      if (key === shown.current) {
        restore(back);
        return;
      }
      const since = (kept.current.get(key) ?? []).filter((item) => !back.some((other) => other.id === item.id));
      kept.current.set(key, [...back, ...since]);
    },
    [restore],
  );

  const sent = useCallback(
    (gone: readonly Attachment[]) => {
      clear(gone);
      const ids = new Set(gone.map((item) => item.id));
      for (const [key, waiting] of kept.current) {
        const left = waiting.filter((item) => !ids.has(item.id));
        if (left.length === 0) kept.current.delete(key);
        else kept.current.set(key, left);
      }
    },
    [clear],
  );

  const move = useCallback(
    (from: ConversationKey, to: ConversationKey) => {
      if (from === to) return;
      if (from === shown.current) {
        carrying.current = to;
        return;
      }
      const moving = kept.current.get(from);
      if (moving === undefined) return;
      kept.current.delete(from);
      restoreTo(to, moving);
    },
    [restoreTo],
  );

  const forget = useCallback(
    (key: ConversationKey) => {
      if (key === shown.current) clear();
      else kept.current.delete(key);
    },
    [clear],
  );

  return useMemo(() => ({ restoreTo, sent, move, forget }), [restoreTo, sent, move, forget]);
}
