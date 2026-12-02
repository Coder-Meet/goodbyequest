import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useUploadFile, userMessage } from "@/api";
import { notify } from "@/lib/notify";
import { asApiError } from "../asApiError";
import type { Attachment } from "../attachments/useAttachments";
import { uploadFailed } from "../copy";
import { IDLE, type SendFailure, sendReducer, type SendState } from "./sendMachine";

/** What the student pressed Send on. */
export interface OutgoingMessage {
  /** As typed; trimmed before it is sent. */
  text: string;
  attachments: readonly Attachment[];
}

/** What the page's `send` gets once every file is up. */
export interface SendInput {
  /** Trimmed. */
  text: string;
  /** The upload contexts, in the order the files were attached (AI-06). */
  contexts: string[];
  /** What to print under the student's message. */
  attachmentNames: string[];
}

export type SendResult<Reply> =
  | { ok: true; reply: Reply }
  | { ok: false; failure: SendFailure }
  /** Nothing was done: a send was already running (CH-05, AI-03), or there was nothing to retry. */
  | { ok: false; skipped: "busy" | "nothing" };

export interface UseSendWithUploadsOptions<Reply> {
  /** Sends the message: `useChatSend().mutateAsync`, `useScheduleAiSend().mutateAsync`. */
  send: (input: SendInput) => Promise<Reply>;
  /**
   * Every file is up and the message is about to go: clear the composer and show the student's
   * message (AI-06, CH-10).
   */
  onCommit?: (message: OutgoingMessage) => void;
  /** The message itself failed after `onCommit`: put it back in the composer (AI-18, CH-23). */
  onRestore?: (message: OutgoingMessage) => void;
}

export interface SendWithUploads<Reply> {
  status: SendState["status"];
  state: SendState;
  /** Upload progress by attachment id, for the composer's chips. */
  uploads: Readonly<Record<string, "uploading" | "uploaded">>;
  /** The last message submitted, for Retry. */
  lastMessage: OutgoingMessage | null;
  submit: (message: OutgoingMessage) => Promise<SendResult<Reply>>;
  /** Sends the last message again. Files that went up are not uploaded again (CH-09). */
  retry: () => Promise<SendResult<Reply>>;
  /** Back to idle after a failure (a new chat). Does nothing while a send runs. */
  reset: () => void;
}

/**
 * Sends a message with its files (map 3.6; AI-05, AI-06, CH-08 to CH-10): uploads each file in
 * order, stops at the first failure with the toast "Upload failed: <reason>" and nothing sent (the
 * text and files stay in the composer), then sends the message with the upload contexts. A second
 * submit while one runs is ignored, including a double click in the same tick.
 */
export function useSendWithUploads<Reply>({ send, onCommit, onRestore }: UseSendWithUploadsOptions<Reply>): SendWithUploads<Reply> {
  const upload = useUploadFile();
  const uploadFile = upload.mutateAsync;
  const [state, dispatch] = useReducer(sendReducer, IDLE);
  const [uploads, setUploads] = useState<Readonly<Record<string, "uploading" | "uploaded">>>({});
  const [lastMessage, setLastMessage] = useState<OutgoingMessage | null>(null);
  // The reducer's state arrives on the next render; this guard holds within the same tick.
  const running = useRef(false);
  const latest = useRef({ send, onCommit, onRestore });
  useLayoutEffect(() => {
    latest.current = { send, onCommit, onRestore };
  });

  const markUpload = useCallback((id: string, status: "uploading" | "uploaded" | null) => {
    setUploads((current) => {
      const next = { ...current };
      if (status === null) delete next[id];
      else next[id] = status;
      return next;
    });
  }, []);

  const submit = useCallback(
    async (message: OutgoingMessage): Promise<SendResult<Reply>> => {
      if (running.current) return { ok: false, skipped: "busy" };
      running.current = true;
      setLastMessage(message);
      dispatch({ type: "start", uploads: message.attachments.length });
      try {
        const contexts: string[] = [];
        for (const attachment of message.attachments) {
          markUpload(attachment.id, "uploading");
          try {
            const uploaded = await uploadFile(await attachment.prepared);
            contexts.push(uploaded.context);
            markUpload(attachment.id, "uploaded");
            dispatch({ type: "uploaded" });
          } catch (thrown) {
            const error = asApiError(thrown);
            markUpload(attachment.id, null);
            dispatch({ type: "uploadFailed", attachmentName: attachment.name, error });
            notify.error(uploadFailed(userMessage(error)));
            return { ok: false, failure: { stage: "upload", attachmentName: attachment.name, error } };
          }
        }
        dispatch({ type: "sendStarted" });
        latest.current.onCommit?.(message);
        try {
          const reply = await latest.current.send({
            text: message.text.trim(),
            contexts,
            attachmentNames: message.attachments.map((attachment) => attachment.name),
          });
          dispatch({ type: "sent" });
          setUploads({});
          return { ok: true, reply };
        } catch (thrown) {
          const error = asApiError(thrown);
          dispatch({ type: "sendFailed", error });
          latest.current.onRestore?.(message);
          return { ok: false, failure: { stage: "send", error } };
        }
      } finally {
        running.current = false;
      }
    },
    [markUpload, uploadFile],
  );

  const retry = useCallback(
    () => (lastMessage === null ? Promise.resolve<SendResult<Reply>>({ ok: false, skipped: "nothing" }) : submit(lastMessage)),
    [lastMessage, submit],
  );

  const reset = useCallback(() => {
    if (running.current) return;
    dispatch({ type: "reset" });
    setUploads({});
    setLastMessage(null);
  }, []);

  return useMemo(
    () => ({ status: state.status, state, uploads, lastMessage, submit, retry, reset }),
    [state, uploads, lastMessage, submit, retry, reset],
  );
}
