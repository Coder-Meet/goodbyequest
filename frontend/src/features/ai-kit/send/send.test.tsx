import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api";
import { server } from "@/test/server";
import type { Attachment } from "../attachments/useAttachments";
import { kitWrapper } from "../testing/renderKit";
import { classifyAiFailure, unansweredFailure } from "./aiFailure";
import { IDLE, isBusy, sendReducer, type SendState } from "./sendMachine";
import { type OutgoingMessage, type SendInput, useSendWithUploads } from "./useSendWithUploads";

const error = new ApiError({ kind: "server", status: 500 });

describe("sendReducer (map 3.6: idle, uploading, sending, error)", () => {
  const run = (...events: Parameters<typeof sendReducer>[1][]) => events.reduce<SendState>(sendReducer, IDLE);

  it("uploads each file, then sends, then is idle again", () => {
    expect(run({ type: "start", uploads: 2 })).toEqual({ status: "uploading", done: 0, total: 2 });
    expect(run({ type: "start", uploads: 2 }, { type: "uploaded" })).toEqual({ status: "uploading", done: 1, total: 2 });
    const sending = run({ type: "start", uploads: 1 }, { type: "uploaded" }, { type: "sendStarted" });
    expect(sending).toEqual({ status: "sending" });
    expect(sendReducer(sending, { type: "sent" })).toEqual(IDLE);
  });

  it("goes straight to sending a message without files", () => {
    expect(run({ type: "start", uploads: 0 })).toEqual({ status: "sending" });
  });

  it("stops at an upload failure or a send failure, keeping what failed", () => {
    expect(run({ type: "start", uploads: 2 }, { type: "uploadFailed", attachmentName: "a.pdf", error })).toEqual({
      status: "error",
      failure: { stage: "upload", attachmentName: "a.pdf", error },
    });
    expect(run({ type: "start", uploads: 0 }, { type: "sendFailed", error })).toEqual({ status: "error", failure: { stage: "send", error } });
  });

  it("ignores events that do not fit, so nothing can move a send backwards or start a second one", () => {
    const uploading = run({ type: "start", uploads: 2 });
    expect(sendReducer(uploading, { type: "start", uploads: 0 })).toBe(uploading);
    expect(sendReducer(uploading, { type: "sendStarted" })).toBe(uploading);
    expect(sendReducer(uploading, { type: "reset" })).toBe(uploading);
    expect(sendReducer(IDLE, { type: "sent" })).toBe(IDLE);
    expect(sendReducer(IDLE, { type: "uploaded" })).toBe(IDLE);
    const done = run({ type: "start", uploads: 1 }, { type: "uploaded" });
    expect(sendReducer(done, { type: "uploaded" })).toBe(done);
    expect(isBusy(uploading)).toBe(true);
    expect(isBusy({ status: "error", failure: { stage: "send", error } })).toBe(false);
  });

  it("starts again from an error, and resets to idle", () => {
    const failed = run({ type: "start", uploads: 0 }, { type: "sendFailed", error });
    expect(sendReducer(failed, { type: "start", uploads: 1 })).toEqual({ status: "uploading", done: 0, total: 1 });
    expect(sendReducer(failed, { type: "reset" })).toEqual(IDLE);
  });
});

describe("classifyAiFailure (CH-19 to CH-22, AI-17 to AI-19)", () => {
  it.each([
    ["thread_message_limit", "threadMessages"],
    ["thread_locked", "threadLocked"],
    ["thread_count_limit", "threadCount"],
    ["ai_spending_limit", "budget"],
    ["something_new", "other"],
  ] as const)("reads the limit %s as %s, keeping the server’s sentence", (code, limit) => {
    const quota = new ApiError({ kind: "quota", status: 429, code, serverMessage: "This conversation has reached its 15-message limit." });
    expect(classifyAiFailure(quota)).toEqual({ kind: "limit", limit, message: "This conversation has reached its 15-message limit." });
  });

  it("tells a real rate limit, a timeout and a server failure apart from the rest", () => {
    expect(classifyAiFailure(new ApiError({ kind: "rate_limited", status: 429, retryAfterMs: 2000 }))).toEqual({ kind: "rateLimited" });
    expect(classifyAiFailure(new ApiError({ kind: "timeout" }))).toEqual({ kind: "timeout" });
    expect(classifyAiFailure(new ApiError({ kind: "server", status: 500 }))).toEqual({ kind: "unavailable" });
    expect(classifyAiFailure(new ApiError({ kind: "network" }))).toEqual({ kind: "error" });
    expect(classifyAiFailure(new Error("boom"))).toEqual({ kind: "error" });
  });

  it("reads a turn the server did not answer (status timeout, error, not_ready) as the matching failure", () => {
    expect([unansweredFailure("timeout"), unansweredFailure("error"), unansweredFailure("notReady")]).toEqual([{ kind: "deadline" }, { kind: "error" }, { kind: "unavailable" }]);
  });
});

function attachment(id: string, name: string, type = "application/pdf"): Attachment {
  const file = new File([`contents of ${name}`], name, { type });
  return { id, name, kind: type === "application/pdf" ? "pdf" : "image", file, prepared: Promise.resolve(file) };
}

/** The upload route: records each file name, answers a context per file, fails for `failFor`. */
function uploadRoute(failFor: string | null = null) {
  const names: string[] = [];
  server.use(
    http.post("*/api/chat/upload", async ({ request }) => {
      const file = (await request.formData()).get("file");
      const name = file === null || typeof file === "string" ? "?" : file.name;
      names.push(name);
      if (name === failFor) return HttpResponse.json({ detail: `File too large (12.0MB). Max: 10MB` }, { status: 413 });
      return HttpResponse.json({ file_id: `${name.length.toString(16).padStart(12, "0")}_pdf`, filename: name, file_type: "pdf", context: `context of ${name}` });
    }),
  );
  return names;
}

function setup(send: (input: SendInput) => Promise<string>) {
  const onCommit = vi.fn<(message: OutgoingMessage) => void>();
  const onRestore = vi.fn<(message: OutgoingMessage) => void>();
  const { wrapper } = kitWrapper();
  const hook = renderHook(() => useSendWithUploads({ send, onCommit, onRestore }), { wrapper });
  return { ...hook, onCommit, onRestore };
}

describe("useSendWithUploads (AI-05, AI-06, CH-08 to CH-10)", () => {
  it("uploads the files in order, clears the composer, then sends the text with the contexts", async () => {
    const names = uploadRoute();
    const send = vi.fn((input: SendInput) => Promise.resolve(`reply to ${input.text}`));
    const { result, onCommit } = setup(send);
    const message = { text: "  Compare CS 341 with CS 350.  ", attachments: [attachment("a", "audit.pdf"), attachment("b", "outline.pdf")] };
    let outcome: Awaited<ReturnType<typeof result.current.submit>> | undefined;
    await act(async () => {
      outcome = await result.current.submit(message);
    });
    expect(names).toEqual(["audit.pdf", "outline.pdf"]);
    expect(onCommit).toHaveBeenCalledWith(message);
    expect(send).toHaveBeenCalledWith({
      text: "Compare CS 341 with CS 350.",
      contexts: ["context of audit.pdf", "context of outline.pdf"],
      attachmentNames: ["audit.pdf", "outline.pdf"],
    });
    expect(onCommit.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0] ?? 0);
    expect(outcome).toEqual({ ok: true, reply: "reply to Compare CS 341 with CS 350." });
    expect(result.current.status).toBe("idle");
  });

  it("stops at the first failed upload with 'Upload failed: <reason>', sends nothing, and keeps the composer", async () => {
    const names = uploadRoute("scan.pdf");
    const send = vi.fn(() => Promise.resolve("never"));
    const { result, onCommit } = setup(send);
    await act(async () => {
      await result.current.submit({ text: "Hi", attachments: [attachment("a", "audit.pdf"), attachment("b", "scan.pdf"), attachment("c", "late.pdf")] });
    });
    expect(names).toEqual(["audit.pdf", "scan.pdf"]);
    expect(send).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(result.current.state).toMatchObject({ status: "error", failure: { stage: "upload", attachmentName: "scan.pdf" } });
    expect(result.current.uploads).toEqual({ a: "uploaded" });
    expect(await screen.findByText("Upload failed: That file is too large to upload.")).toBeInTheDocument();
  });

  it("puts the message back when the send itself fails, and never uploads a file twice on retry (CH-09)", async () => {
    const names = uploadRoute();
    const send = vi.fn<(input: SendInput) => Promise<string>>().mockRejectedValueOnce(new ApiError({ kind: "timeout" })).mockResolvedValueOnce("late answer");
    const { result, onRestore } = setup(send);
    const message = { text: "Hi", attachments: [attachment("a", "audit.pdf")] };
    await act(async () => {
      await result.current.submit(message);
    });
    expect(onRestore).toHaveBeenCalledWith(message);
    expect(result.current.state).toMatchObject({ status: "error", failure: { stage: "send", error: { kind: "timeout" } } });
    expect(result.current.uploads).toEqual({ a: "uploaded" });
    await act(async () => {
      expect(await result.current.retry()).toEqual({ ok: true, reply: "late answer" });
    });
    expect(names).toEqual(["audit.pdf"]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("shows each file uploading, one at a time", async () => {
    let release: (() => void) | null = null;
    server.use(
      http.post("*/api/chat/upload", async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json({ file_id: "000000000001_pdf", filename: "audit.pdf", file_type: "pdf", context: "x" });
      }),
    );
    const { result } = setup(() => Promise.resolve("ok"));
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current.submit({ text: "", attachments: [attachment("a", "audit.pdf")] });
    });
    await waitFor(() => expect(release).not.toBeNull());
    expect(result.current.uploads).toEqual({ a: "uploading" });
    expect(result.current.state).toEqual({ status: "uploading", done: 0, total: 1 });
    await act(async () => {
      release?.();
      await pending;
    });
    expect(result.current.status).toBe("idle");
  });

  it("ignores a second submit while one runs, even in the same tick (CH-05, AI-03)", async () => {
    let finish: (reply: string) => void = () => undefined;
    const send = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const { result } = setup(send);
    let first: Promise<unknown> = Promise.resolve();
    let second: unknown;
    await act(async () => {
      first = result.current.submit({ text: "one", attachments: [] });
      second = await result.current.submit({ text: "two", attachments: [] });
    });
    expect(second).toEqual({ ok: false, skipped: "busy" });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish("done");
      await first;
    });
  });

  it("has nothing to retry before a send, and resets after a failure but not while sending", async () => {
    const send = vi.fn<(input: SendInput) => Promise<string>>().mockRejectedValue(new ApiError({ kind: "network" }));
    const { result } = setup(send);
    await act(async () => {
      expect(await result.current.retry()).toEqual({ ok: false, skipped: "nothing" });
      await result.current.submit({ text: "Hi", attachments: [] });
    });
    expect(result.current.status).toBe("error");
    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");
    expect(result.current.lastMessage).toBeNull();
  });
});
