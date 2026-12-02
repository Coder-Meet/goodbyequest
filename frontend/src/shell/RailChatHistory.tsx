import { createContext, type ReactNode, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { RAIL_HIDDEN_WIDTHS } from "./useRailIconsOnly";

/**
 * The place in the rail under AI Chat, provided by `AppShell` while the rail is on screen with its
 * labels (from 1200px up, not collapsed); null otherwise.
 */
export const RailChatHistorySlotContext = createContext<HTMLElement | null>(null);

/**
 * Whether the rail can hold the chat history right now. Where it cannot (phones, and a rail that
 * shows icons only), the chat page offers the history itself (DESIGN-SPEC e and f, AI Chat).
 */
export function useRailShowsChatHistory(): boolean {
  return useContext(RailChatHistorySlotContext) !== null;
}

/**
 * For the chat page: draws the chat history in the rail, under AI Chat (DESIGN-SPEC e: "+ New
 * chat", the recent threads, "All chats · 3 of 30", built from `RailSubList` and
 * `railSubItemClassName`). The design keeps one history, there, rather than a second sidebar. It
 * renders nothing where the rail cannot hold it.
 */
export function RailChatHistory({ children }: { children: ReactNode }) {
  const slot = useContext(RailChatHistorySlotContext);
  return slot === null ? null : createPortal(children, slot);
}

/**
 * The shell's side: a ref for the element under AI Chat (the rail renders it only while it shows
 * labels), and the slot to provide, which is null while the rail is hidden on a phone.
 */
export function useRailChatHistorySlot(): { slotRef: (element: HTMLDivElement | null) => void; slot: HTMLElement | null } {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const railHidden = useMediaQuery(RAIL_HIDDEN_WIDTHS);
  return { slotRef: setElement, slot: railHidden ? null : element };
}
