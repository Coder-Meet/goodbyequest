import { create } from "zustand";
import type { ScheduleAiReply } from "@/domain/scheduleAi";

/**
 * A Schedule AI answer that has arrived but whose message ids are not known yet: the reply carries
 * the thread, not the message, and proposals and file names are kept by message id. It is held here
 * until the thread's messages load, then written to the message overlay and let go. In memory only,
 * and outside any component, so an answer that lands while the student is on another page is kept
 * for when they come back (AI-16). Keyed by schedule: schedule ids belong to one student.
 */
export interface HeldReply {
  threadId: number;
  question: string;
  attachmentNames: readonly string[];
  /** Only answers are held: a turn the server did not answer is a failure, not a reply to show. */
  reply: Extract<ScheduleAiReply, { kind: "answer" }>;
  /** When the answer arrived (ms): only a thread read after this holds it. */
  at: number;
}

const heldReplies = create<{ bySchedule: Readonly<Record<number, HeldReply>> }>(() => ({ bySchedule: {} }));

export function holdReply(scheduleId: number, held: HeldReply): void {
  heldReplies.setState((state) => ({ bySchedule: { ...state.bySchedule, [scheduleId]: held } }));
}

export function releaseReply(scheduleId: number): void {
  heldReplies.setState((state) => ({ bySchedule: Object.fromEntries(Object.entries(state.bySchedule).filter(([id]) => Number(id) !== scheduleId)) }));
}

export function useHeldReply(scheduleId: number): HeldReply | null {
  return heldReplies((state) => state.bySchedule[scheduleId] ?? null);
}
