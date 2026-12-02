import type { ChatThread, ChatThreadSummary } from "@/domain/chat";
import { displayTitle } from "./titles";

export interface ChatHeading {
  /** The head's h2 (the page's h1 is "AI Chat"): the thread's title, "New chat", or "AI Chat" while it is not known yet. */
  title: string;
  /** The tab's title for a thread; null keeps the route's own ("AI Chat"). */
  documentTitle: string | null;
  /** The day the thread started. */
  startedOn: Date | null;
}

type Shown = { kind: "resolving" } | { kind: "new" } | { kind: "thread"; threadId: number };

/**
 * What the head says about the open conversation (spec f, AI Chat). A thread is named from its own
 * data, or from the chat list while it loads; its start is the list's date, else its first message's.
 */
export function chatHeading(view: Shown, thread: ChatThread | undefined, threads: readonly ChatThreadSummary[] | undefined): ChatHeading {
  if (view.kind === "new") return { title: "New chat", documentTitle: null, startedOn: null };
  if (view.kind === "resolving") return { title: "AI Chat", documentTitle: null, startedOn: null };
  const summary = threads?.find((candidate) => candidate.id === view.threadId);
  const startedOn = summary?.createdAt ?? thread?.messages[0]?.createdAt ?? null;
  if (thread === undefined && summary === undefined) return { title: "AI Chat", documentTitle: null, startedOn: null };
  const title = displayTitle({ title: thread?.title ?? summary?.title ?? null, createdAt: startedOn });
  return { title, documentTitle: title, startedOn };
}
