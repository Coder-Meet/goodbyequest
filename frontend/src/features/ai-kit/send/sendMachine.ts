import type { ApiError } from "@/api";

/**
 * The life of one send (map 3.6: idle, uploading, sending, error). Files go up one at a time, then
 * the message; a failure at either step stops there. Events that do not fit the current state are
 * ignored, so a late or doubled event cannot move a send backwards.
 */

export type SendFailure =
  /** A file did not upload: nothing was sent (AI-05, CH-08). */
  | { stage: "upload"; attachmentName: string; error: ApiError }
  /** Every file went up, then the message itself failed. */
  | { stage: "send"; error: ApiError };

export type SendState =
  | { status: "idle" }
  | { status: "uploading"; done: number; total: number }
  | { status: "sending" }
  | { status: "error"; failure: SendFailure };

type SendEvent =
  | { type: "start"; uploads: number }
  | { type: "uploaded" }
  | { type: "uploadFailed"; attachmentName: string; error: ApiError }
  | { type: "sendStarted" }
  | { type: "sent" }
  | { type: "sendFailed"; error: ApiError }
  | { type: "reset" };

export const IDLE: SendState = { status: "idle" };

/** Uploading or sending: no new send may start, and the composer's Send is off. */
export function isBusy(state: SendState): boolean {
  return state.status === "uploading" || state.status === "sending";
}

export function sendReducer(state: SendState, event: SendEvent): SendState {
  switch (event.type) {
    case "start":
      if (isBusy(state)) return state;
      return event.uploads > 0 ? { status: "uploading", done: 0, total: event.uploads } : { status: "sending" };
    case "uploaded":
      return state.status === "uploading" && state.done < state.total ? { ...state, done: state.done + 1 } : state;
    case "uploadFailed":
      return state.status === "uploading"
        ? { status: "error", failure: { stage: "upload", attachmentName: event.attachmentName, error: event.error } }
        : state;
    case "sendStarted":
      return state.status === "uploading" && state.done === state.total ? { status: "sending" } : state;
    case "sent":
      return state.status === "sending" ? IDLE : state;
    case "sendFailed":
      return state.status === "sending" ? { status: "error", failure: { stage: "send", error: event.error } } : state;
    case "reset":
      return isBusy(state) ? state : IDLE;
  }
}
