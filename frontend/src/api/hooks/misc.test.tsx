import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import usage from "@/demo/fixtures/authed/chat-usage.json";
import upload from "@/demo/fixtures/authed/chat-upload-response-pdf.json";
import trevorBrown from "@/demo/fixtures/public/professor-7243-trevor-brown.json";
import { createFakeBackend, json, renderDataHook } from "../testing";
import { useProfessor } from "./professors";
import { useUploadFile } from "./upload";
import { useUsage } from "./usage";

describe("useProfessor (PR-01, PR-02)", () => {
  it("loads a professor without a token", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/professors/7243", () => json(trevorBrown));
    const { result } = renderDataHook(() => useProfessor(7243), { backend });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.name).toBe(trevorBrown.name);
    expect(backend.calls[0]?.headers.get("Authorization")).toBeNull();
  });

  it("sends nothing for an id that is not a number", () => {
    const backend = createFakeBackend();
    const { result } = renderDataHook(() => useProfessor(null), { backend });
    expect(result.current.fetchStatus).toBe("idle");
    expect(backend.calls).toHaveLength(0);
  });
});

describe("useUsage", () => {
  it("loads the usage summary", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/chat/usage", () => json(usage));
    const { result } = renderDataHook(() => useUsage(), { backend });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.messagesPerChatThread).toBe(usage.messages_per_thread_limit);
  });

  it("reports a malformed answer as an error, never as numbers (ST-12)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("GET", "/api/chat/usage", () => new Response("", { status: 200 }));
    const { result } = renderDataHook(() => useUsage(), { backend });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ kind: "contract" });
    expect(log).toHaveBeenCalledWith("GET /api/chat/usage answered with an empty body.");
  });
});

describe("useUploadFile (CH-09)", () => {
  it("uploads each file once: a retry reuses the finished upload", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/chat/upload", () => json(upload));
    const { result } = renderDataHook(() => useUploadFile(), { backend });
    const file = new File(["%PDF-1.7"], "transcript.pdf", { type: "application/pdf" });

    const first = await act(() => result.current.mutateAsync(file));
    const second = await act(() => result.current.mutateAsync(file));

    expect(second).toEqual(first);
    expect(first).toMatchObject({ filename: upload.filename, kind: "pdf" });
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]?.body).toBeInstanceOf(FormData);
  });

  it("forgets a failed upload, so it can be tried again", async () => {
    const backend = createFakeBackend();
    let attempt = 0;
    backend.on("POST", "/api/chat/upload", () => {
      attempt += 1;
      return attempt === 1 ? json({ detail: "File too large (12.4MB). Max: 10MB" }, 413) : json(upload);
    });
    const { result } = renderDataHook(() => useUploadFile(), { backend });
    const file = new File(["%PDF-1.7"], "transcript.pdf", { type: "application/pdf" });

    await act(async () => {
      await expect(result.current.mutateAsync(file)).rejects.toMatchObject({ kind: "validation", status: 413 });
    });
    await act(() => result.current.mutateAsync(file));
    expect(backend.calls).toHaveLength(2);
  });
});
