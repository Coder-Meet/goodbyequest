import { z } from "zod";
import { useStore } from "zustand";
import { createUserStore } from "@/stores/createUserStore";
import type { PendingQuestion } from "../lib/conversation";

/**
 * The question on its way (map 5.5, 5.6: `gq:<user>:pending-send`), kept so that a reload while
 * waiting still shows it, checks the thread for the answer and offers Retry when none came (CH-18).
 * One at a time: the chat sends one message at once.
 */
export interface PendingSend extends PendingQuestion {
  /** The thread the answer goes to; null while a new chat's thread is being created. */
  threadId: number | null;
  /** While `threadId` is null: which new chat the question was asked in (see `chatSession`). */
  newChat: number | null;
}

interface PendingSendState {
  pending: PendingSend | null;
}

const pendingSchema = z.object({
  threadId: z.number().int().positive().nullable(),
  newChat: z.number().int().nullable(),
  text: z.string(),
  attachmentNames: z.array(z.string()),
  startedAt: z.number(),
  afterMessageId: z.number().int().nullable(),
});

const schema: z.ZodType<PendingSendState, z.ZodTypeDef, unknown> = z.object({ pending: pendingSchema.nullable().catch(null) });

export const pendingSendStore = createUserStore<PendingSendState>("pending-send", { version: 1, schema, initialState: { pending: null } });

export function usePendingSend(): PendingSend | null {
  return useStore(pendingSendStore, (state) => state.pending);
}

export function setPendingSend(pending: PendingSend | null): void {
  pendingSendStore.setState({ pending });
}

/** The new chat's thread exists now: the answer goes there. */
export function pendingThreadCreated(threadId: number): void {
  pendingSendStore.setState(({ pending }) => ({ pending: pending === null ? null : { ...pending, threadId, newChat: null } }));
}
