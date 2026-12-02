import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useNavigation, useParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ApiError } from "@/api";
import { routes } from "@/app/routes";
import type { ChatThreadSummary } from "@/domain/chat";
import { parseThreadParam } from "../lib/routeThread";
import { nextNewChat, useNewChat } from "../state/chatSession";
import { chatUiStore, type ConversationKey, moveDraft, setLastOpen, useLastOpen } from "../state/chatUiStore";
import { useStillHere } from "./useStillHere";

/** What the page shows: a thread, the new chat, or nothing yet while `/app/chat` decides. */
export type ChatView = { kind: "resolving" } | { kind: "new"; newChat: number } | { kind: "thread"; threadId: number };

export interface ChatViewControl {
  view: ChatView;
  /** The thread asked for does not exist: the page says so once, in the new chat (CH-04, CH-30). */
  missingThread: boolean;
  /** "New chat" (CH-03). `carryDraftFrom` moves that conversation's draft into it (a full thread's message). */
  startNewChat: (options?: { carryDraftFrom?: ConversationKey; replace?: boolean }) => void;
  /**
   * A thread turned out not to exist: its draft moves to the new chat. If it is the one on screen,
   * the new chat takes its place and says why.
   */
  threadGone: (threadId: number) => void;
  clearMissingThread: () => void;
}

/**
 * Which conversation is open, kept in the URL (map D10, CH-02 to CH-04). `/app/chat/:threadId` opens
 * that thread. `/app/chat` opens the conversation open last: the new chat after "New chat" (also
 * after visiting another page), a thread by its id, or for a student who never opened one, the most
 * recent thread, else the new chat.
 */
export function useChatView(threads: UseQueryResult<ChatThreadSummary[], ApiError>): ChatViewControl {
  const { threadId: param } = useParams();
  const routeId = parseThreadParam(param);
  const lastOpen = useLastOpen();
  const newChat = useNewChat();
  const navigate = useNavigate();
  // While the app is on its way to another page (a link, the tour), the chat must not redirect over it.
  const leaving = useNavigation().state !== "idle";
  const [missingThread, setMissingThread] = useState(false);
  const stillHere = useStillHere();
  const shownRoute = useRef(routeId);
  useLayoutEffect(() => {
    shownRoute.current = routeId;
  });

  const mostRecent = threads.data?.[0]?.id ?? null;
  let landing: "wait" | ConversationKey = "wait";
  if (routeId === null) {
    if (lastOpen !== null) landing = lastOpen;
    else if (threads.isError) landing = "new";
    else if (threads.data !== undefined) landing = mostRecent ?? "new";
  }

  useEffect(() => {
    if (routeId === "invalid") {
      setMissingThread(true);
      setLastOpen("new");
      navigate(routes.chat(), { replace: true });
    } else if (routeId !== null) {
      setLastOpen(routeId);
    } else if (typeof landing === "number") {
      if (!leaving) navigate(routes.chatThread(landing), { replace: true });
    } else if (landing === "new") {
      // Decided once: a first chat arriving in the list later must not pull the page away from it.
      setLastOpen("new");
    }
  }, [routeId, landing, leaving, navigate]);

  // Opening a thread retires the notice about the one that was missing.
  useEffect(() => {
    if (typeof routeId === "number") setMissingThread(false);
  }, [routeId]);

  const startNewChat = useCallback(
    ({ carryDraftFrom, replace = false }: { carryDraftFrom?: ConversationKey; replace?: boolean } = {}) => {
      if (carryDraftFrom !== undefined) moveDraft(carryDraftFrom, "new");
      nextNewChat();
      setLastOpen("new");
      setMissingThread(false);
      if (routeId !== null) navigate(routes.chat(), { replace });
    },
    [navigate, routeId],
  );

  const threadGone = useCallback(
    (threadId: number) => {
      moveDraft(threadId, "new");
      if (chatUiStore.getState().lastOpen === threadId) setLastOpen("new");
      // A send to a thread the student has since left can fail long after; it never pulls them away.
      if (!stillHere() || shownRoute.current !== threadId) return;
      setMissingThread(true);
      navigate(routes.chat(), { replace: true });
    },
    [navigate, stillHere],
  );

  const clearMissingThread = useCallback(() => setMissingThread(false), []);

  const view = useMemo((): ChatView => {
    if (typeof routeId === "number") return { kind: "thread", threadId: routeId };
    return landing === "new" ? { kind: "new", newChat } : { kind: "resolving" };
  }, [routeId, landing, newChat]);
  return { view, missingThread, startNewChat, threadGone, clearMissingThread };
}
