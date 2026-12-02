import { createElement } from "react";
import type { ExternalToast, toast as sonnerToast } from "sonner";
import { userMessage } from "@/api/errors";
import { CodeText, splitCodes } from "./codeText";

/**
 * The app's toasts (DESIGN-SPEC e, Toast). Components call this, never Sonner directly, so there is
 * one toast system and one place where an error becomes text.
 *
 * A toast is one sentence (codes in it are set in mono) with at most one quiet action: "Undo",
 * "Open schedule", "Retry". It goes after 4 seconds; an error stays until it is dismissed.
 */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface NotifyOptions {
  action?: ToastAction;
  /**
   * Codes in the sentence that are not course codes, to be set in mono too: the class number in
   * "Add class 4904 on Quest.", a time. Course codes are found without being listed.
   */
  codes?: readonly string[];
  /** How long the toast stays, in milliseconds, when the default is too short to read it. Errors stay until dismissed. */
  duration?: number;
  /**
   * Names the toast, so a later toast with the same id replaces it instead of stacking, and
   * `notify.dismiss(id)` can take it away (a failure the next attempt has made untrue).
   */
  id?: string;
}

/**
 * Sonner's `toast`. Only its type is imported here: Sonner arrives with the toaster, after the first
 * paint, so that it stays out of the first load (map 5.13).
 */
export type ToastApi = typeof sonnerToast;

type Post = (toast: ToastApi) => void;

/** The toaster listening now. An object per connection, so a late disconnect cannot cut off a newer one. */
let connection: { toast: ToastApi } | null = null;
const waiting: Post[] = [];

function show(post: Post): void {
  if (connection === null) waiting.push(post);
  else post(connection.toast);
}

/**
 * Called by the toaster once Sonner listens. Toasts asked for before that wait here and are shown
 * now, in order, so none is lost while the toaster loads. Returns the call that disconnects it.
 */
export function connectToaster(toast: ToastApi): () => void {
  const current = { toast };
  connection = current;
  for (const post of waiting.splice(0)) post(toast);
  return () => {
    if (connection === current) connection = null;
  };
}

const ERROR_STAYS = Number.POSITIVE_INFINITY;

/**
 * The action as the toast draws it: its label in a span that ends in an ellipsis when the toast
 * cannot give it its whole width (`toastClassNames.actionButton` caps the button), with the whole
 * label in its tooltip. The text is all there, so the button's accessible name is the whole label.
 */
function actionOf({ label, onClick }: ToastAction): ExternalToast["action"] {
  return { label: createElement("span", { className: "block truncate", title: label }, label), onClick };
}

/** The toast's options: the caller's duration and action, then the level's own, which win. */
function options(extra: NotifyOptions | undefined, base: ExternalToast = {}): ExternalToast {
  return {
    ...(extra?.duration === undefined ? {} : { duration: extra.duration }),
    ...(extra?.action === undefined ? {} : { action: actionOf(extra.action) }),
    ...(extra?.id === undefined ? {} : { id: extra.id }),
    ...base,
  };
}

/**
 * Plain text stays a string (so it can be found as written); a sentence with a code gets its mono
 * parts. Those go to Sonner as a function: Sonner renders an element title as the whole toast,
 * without its status mark and its action, but calls a function inside the toast's title.
 */
function sentence(message: string, extra: NotifyOptions | undefined) {
  const codes = extra?.codes ?? [];
  return splitCodes(message, codes).some((part) => part.isCode) ? () => createElement(CodeText, { text: message, codes }) : message;
}

export const notify = {
  success(message: string, extra?: NotifyOptions): void {
    show((toast) => toast.success(sentence(message, extra), options(extra)));
  },
  info(message: string, extra?: NotifyOptions): void {
    show((toast) => toast.info(sentence(message, extra), options(extra)));
  },
  warning(message: string, extra?: NotifyOptions): void {
    show((toast) => toast.warning(sentence(message, extra), options(extra)));
  },
  /**
   * Pass either one of our own sentences, or whatever was thrown. A thrown value is never shown
   * as it is: `userMessage` decides the text.
   */
  error(problem: unknown, extra?: NotifyOptions): void {
    const message = typeof problem === "string" ? problem : userMessage(problem);
    show((toast) => toast.error(sentence(message, extra), options(extra, { duration: ERROR_STAYS, closeButton: true })));
  },
  /** Takes away the toast given that `id`, if it is still showing. */
  dismiss(id: string): void {
    show((toast) => {
      toast.dismiss(id);
    });
  },
};
