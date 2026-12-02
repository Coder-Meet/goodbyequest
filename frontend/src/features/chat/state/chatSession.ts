import { create } from "zustand";
import type { AiFailure, Attachment } from "@/features/ai-kit";
import type { ConversationKey } from "./chatUiStore";

/**
 * What became of the last message in a conversation, when it is not an answer. Shown as a row in
 * that conversation until the next send there (CH-19 to CH-25).
 */
export type ChatOutcome =
  | { kind: "failed"; failure: AiFailure }
  /**
   * The server answered that the turn timed out or failed (`status`). It stored the question and its
   * apology (`replyId`); this row stands for them while the question is back in the box.
   */
  | { kind: "turnFailed"; failure: AiFailure; replyId: number }
  /**
   * The server took the message, but neither its answer nor the thread could be read: sent and
   * stored, so the message is not back in the box and there is nothing to retry.
   */
  | { kind: "unread" }
  /** The backend answered with its warm-up notice and saved nothing (CH-25). */
  | { kind: "warmingUp" }
  /** After a reload, the thread was checked and no answer came (CH-18). */
  | { kind: "unanswered" }
  /** The page reloaded before a new chat's thread existed, so the message never went. */
  | { kind: "unsent" };

/**
 * The message from this tab on its way: one at a time in the whole tab, whichever page instance
 * sent it, so a chat page opened again while it is out cannot send a second (CH-05, CH-17).
 */
export type Outgoing =
  /**
   * Its files are going up. Until they are, it is still its conversation's box: its text in that
   * draft, its files as chips (CH-08); a page opened meanwhile shows them there (`owner` is the
   * composer that sent it).
   */
  | { phase: "uploading"; owner: symbol; conversation: ConversationKey; newChat: number; attachments: readonly Attachment[] }
  /** It went: the question waits for its answer (recorded in `pendingSendStore`). */
  | { phase: "sending" };

interface ChatSessionState {
  /** Whose session this is; another account's outcomes are never shown (G-15). */
  userId: string | null;
  /** Not persisted: a reload cuts the request, and the question, if it went, is in `pendingSendStore`. */
  outgoing: Outgoing | null;
  /** The new chat on screen. "New chat" starts the next, so an answer can never land in a newer one (CH-14). */
  newChat: number;
  outcomes: Readonly<Record<string, ChatOutcome>>;
}

/**
 * The chat's state in this tab that outlives the page (map 5.5: a send completes after the
 * student leaves and comes back, CH-17) but not a reload. In memory only, per account.
 */
const sessionStore = create<ChatSessionState>(() => ({ userId: null, outgoing: null, newChat: 0, outcomes: {} }));

const outcomeKey = (key: ConversationKey) => String(key);

/** Changes the session of `userId`, starting it afresh when it belonged to another account. */
function update(userId: string, change: (state: ChatSessionState) => Partial<ChatSessionState>): void {
  sessionStore.setState((state) => {
    const own = state.userId === userId ? state : { ...state, userId, outgoing: null, outcomes: {} };
    return { ...own, ...change(own) };
  });
}

/**
 * Records a message as on its way, unless one already is. Read and written in one step, so two
 * presses in the same tick, or in two instances of the page, cannot both send.
 */
export function claimOutgoing(userId: string, outgoing: Outgoing): boolean {
  if (currentOutgoing(userId) !== null) return false;
  update(userId, () => ({ outgoing }));
  return true;
}

export function setOutgoing(userId: string, outgoing: Outgoing | null): void {
  update(userId, () => ({ outgoing }));
}

/**
 * Ends `userId`'s message on its way, if the session still belongs to that account; otherwise does
 * nothing, so a message settling after a sign-out never touches the next account's session (G-15).
 */
export function releaseOutgoing(userId: string): void {
  if (sessionStore.getState().userId === userId) sessionStore.setState({ outgoing: null });
}

export function setOutcome(userId: string, key: ConversationKey, outcome: ChatOutcome | null): void {
  update(userId, ({ outcomes }) => {
    const others = Object.fromEntries(Object.entries(outcomes).filter(([other]) => other !== outcomeKey(key)));
    return { outcomes: outcome === null ? others : { ...others, [outcomeKey(key)]: outcome } };
  });
}

/** Starts a new chat and returns its number. */
export function nextNewChat(): number {
  sessionStore.setState(({ newChat }) => ({ newChat: newChat + 1 }));
  return sessionStore.getState().newChat;
}

export function currentNewChat(): number {
  return sessionStore.getState().newChat;
}

export function currentOutgoing(userId: string): Outgoing | null {
  const { userId: owner, outgoing } = sessionStore.getState();
  return owner === userId ? outgoing : null;
}

/** Calls `listener` on every change of `userId`'s outgoing message, with the one it replaced. */
export function watchOutgoing(userId: string, listener: (next: Outgoing | null, previous: Outgoing | null) => void): () => void {
  return sessionStore.subscribe((state, before) => {
    const next = state.userId === userId ? state.outgoing : null;
    const previous = before.userId === userId ? before.outgoing : null;
    if (next !== previous) listener(next, previous);
  });
}

export function useOutgoing(userId: string): Outgoing | null {
  return sessionStore((state) => (state.userId === userId ? state.outgoing : null));
}

export function useOutcome(userId: string, key: ConversationKey): ChatOutcome | null {
  return sessionStore((state) => (state.userId === userId ? (state.outcomes[outcomeKey(key)] ?? null) : null));
}

export function useNewChat(): number {
  return sessionStore((state) => state.newChat);
}

/** Every test starts from a fresh tab. */
export function resetChatSession(): void {
  sessionStore.setState({ userId: null, outgoing: null, newChat: 0, outcomes: {} }, true);
}
