import { z } from "zod";
import { useStore } from "zustand";
import { createUserStore } from "@/stores/createUserStore";

/** A conversation: a thread by its id, or the new chat that has no thread yet. */
export type ConversationKey = "new" | number;

/** Drafts kept at most; the oldest go first. */
export const MAX_DRAFTS = 50;

interface ChatUiState {
  /** The conversation open last (CH-02, CH-03): a thread, "new" after New chat, null before either. */
  lastOpen: ConversationKey | null;
  /**
   * What is typed in each conversation's box (CH-44, CH-45), oldest first, under "new" or
   * "thread:<id>" (never a bare number, which an object would sort ahead of insertion order).
   */
  drafts: Record<string, string>;
}

const schema: z.ZodType<ChatUiState, z.ZodTypeDef, unknown> = z.object({
  lastOpen: z.union([z.literal("new"), z.number().int().positive()]).nullable().catch(null),
  drafts: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((drafts) => Object.fromEntries(Object.entries(drafts).filter((entry): entry is [string, string] => typeof entry[1] === "string"))),
});

/** Per user (`gq:<user>:chat-ui`), deleted at sign-out (map 5.6). */
export const chatUiStore = createUserStore<ChatUiState>("chat-ui", { version: 1, schema, initialState: { lastOpen: null, drafts: {} } });

const draftKey = (key: ConversationKey) => (key === "new" ? "new" : `thread:${key}`);

export function readDraft(key: ConversationKey): string {
  return chatUiStore.getState().drafts[draftKey(key)] ?? "";
}

export function useDraft(key: ConversationKey): string {
  return useStore(chatUiStore, (state) => state.drafts[draftKey(key)] ?? "");
}

/** Saves a conversation's draft; an empty one is forgotten. The newest draft is kept last. */
export function writeDraft(key: ConversationKey, text: string): void {
  chatUiStore.setState((state) => {
    const others = Object.entries(state.drafts).filter(([other]) => other !== draftKey(key));
    return { drafts: Object.fromEntries(text === "" ? others : [...others.slice(-(MAX_DRAFTS - 1)), [draftKey(key), text]]) };
  });
}

/** Moves a draft to another conversation, ahead of anything already typed there. */
export function moveDraft(from: ConversationKey, to: ConversationKey): void {
  const moving = readDraft(from);
  if (moving === "" || from === to) return;
  const existing = readDraft(to);
  writeDraft(from, "");
  writeDraft(to, existing.trim() === "" ? moving : `${moving}\n\n${existing}`);
}

export function useLastOpen(): ConversationKey | null {
  return useStore(chatUiStore, (state) => state.lastOpen);
}

export function setLastOpen(lastOpen: ConversationKey): void {
  if (chatUiStore.getState().lastOpen !== lastOpen) chatUiStore.setState({ lastOpen });
}
