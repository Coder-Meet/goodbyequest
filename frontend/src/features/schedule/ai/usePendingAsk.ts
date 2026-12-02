import { useMutationState } from "@tanstack/react-query";
import { mutationKeys, type ScheduleAiSendVariables } from "@/api";

/** A message to Schedule AI that is on its way. */
export interface PendingAsk {
  message: string;
  /** When it was sent (ms), for the wait's elapsed time. */
  since: number;
}

const isFor =
  (scheduleId: number) =>
  (variables: unknown): variables is ScheduleAiSendVariables =>
    typeof variables === "object" && variables !== null && "scheduleId" in variables && variables.scheduleId === scheduleId && "message" in variables;

/**
 * The schedule's message on its way to Schedule AI, read from the data layer's mutation state, so it
 * is still there after the student leaves the page and comes back (AI-16).
 */
export function usePendingAsk(scheduleId: number): PendingAsk | null {
  const sending = useMutationState({
    filters: { mutationKey: mutationKeys.scheduleAiSend(), status: "pending" },
    select: (mutation) => ({ variables: mutation.state.variables, since: mutation.state.submittedAt }),
  });
  const forThis = isFor(scheduleId);
  return sending.flatMap(({ variables, since }) => (forThis(variables) ? [{ message: variables.message, since }] : []))[0] ?? null;
}
