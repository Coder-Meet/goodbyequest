import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import selectResponse from "@/demo/fixtures/authed/terms-select-response.json";
import publicTerms from "@/demo/fixtures/public/terms.json";
import { createFakeBackend, createTestQueryClient, json, renderDataHook, TEST_USER, testSession } from "../testing";
import { resolveSelectedTerm, type TermList, termsQueryKey, toTermList, useSelectedTerm, useSelectTerm, useTerms } from "./terms";

const WINTER = { code: "1271", label: "Winter 2027", isDefault: false };
const SPRING = { code: "1275", label: "Spring 2027", isDefault: true };
const FALL = { code: "1279", label: "Fall 2027", isDefault: false };
const LIST: TermList = { terms: [WINTER, SPRING, FALL], currentTermCode: "1279" };
const LIST_RESPONSE = {
  terms: LIST.terms.map((term) => ({ term_code: term.code, label: term.label, is_default: term.isDefault, is_active: true })),
  current_term: "1279",
};

describe("toTermList", () => {
  it("renames the fields and leaves out inactive terms", () => {
    expect(
      toTermList({
        terms: [
          { term_code: "1271", label: "Winter 2027", is_default: true, is_active: true },
          { term_code: "1265", label: "Spring 2026", is_default: false, is_active: false },
        ],
        current_term: "1271",
      }),
    ).toEqual({ terms: [{ code: "1271", label: "Winter 2027", isDefault: true }], currentTermCode: "1271" });
  });
});

describe("resolveSelectedTerm (G-12)", () => {
  it("uses the stored term when it is still active", () => {
    expect(resolveSelectedTerm(LIST, "1271")).toBe(WINTER);
  });

  it("falls back to the server’s current term when the stored one is gone", () => {
    expect(resolveSelectedTerm(LIST, "1261")).toBe(FALL);
    expect(resolveSelectedTerm(LIST, null)).toBe(FALL);
  });

  it("falls back to the default term when the current term is not active either", () => {
    expect(resolveSelectedTerm({ ...LIST, currentTermCode: "1261" }, "1265")).toBe(SPRING);
  });

  it("falls back to the first term when none is marked default", () => {
    expect(resolveSelectedTerm({ terms: [WINTER, FALL], currentTermCode: "1261" }, null)).toBe(WINTER);
  });

  it("is null when no term is active", () => {
    expect(resolveSelectedTerm({ terms: [], currentTermCode: "1271" }, "1271")).toBeNull();
  });
});

describe("useTerms and useSelectedTerm", () => {
  it("loads GET /api/terms with the session’s token, and selects nothing until it has (G-13)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/terms", () => json(publicTerms));
    const { result } = renderDataHook(() => ({ terms: useTerms(), selected: useSelectedTerm() }), { backend });
    expect(result.current.selected).toBeNull();

    await waitFor(() => expect(result.current.terms.isSuccess).toBe(true));
    expect(result.current.selected).toEqual({ code: "1271", label: "Winter 2027", isDefault: true });
    expect(backend.calls[0]?.headers.get("Authorization")).toBe("Bearer token-a");
  });

  it("asks once per session (the list does not go stale)", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/terms", () => json(publicTerms));
    const first = renderDataHook(() => useTerms(), { backend });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    renderDataHook(() => useTerms(), { backend, queryClient: first.queryClient });
    expect(backend.calls).toHaveLength(1);
  });

  it("reports a failed load as an error, never as an empty list", async () => {
    const backend = createFakeBackend();
    backend.on("GET", "/api/terms", () => new Response("Internal Server Error", { status: 500 }));
    const { result } = renderDataHook(() => useTerms(), { backend });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ kind: "server" });
  });
});

/** A query client that already has the term list, as it does once the term gate has loaded it. */
function withTerms(list: TermList) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(termsQueryKey, list);
  return queryClient;
}

describe("the term the old app stored (G-17)", () => {
  it("becomes the first signed-in user’s choice, and nobody else’s", () => {
    window.localStorage.setItem("coursematch-term", JSON.stringify({ state: { selectedTerm: "1271" }, version: 0 }));
    const first = renderDataHook(() => useSelectedTerm(), { backend: createFakeBackend(), queryClient: withTerms(LIST) });
    expect(first.result.current).toEqual(WINTER);
    expect(window.localStorage.getItem("gq:user-a:term")).toContain('"1271"');
    // Left for a rollback to the old app; the import is spent all the same.
    expect(window.localStorage.getItem("coursematch-term")).not.toBeNull();
    first.unmount();

    const second = renderDataHook(() => useSelectedTerm(), {
      backend: createFakeBackend(),
      queryClient: withTerms(LIST),
      session: testSession({ user: { ...TEST_USER, id: "user-b" } }),
    });
    expect(second.result.current).toEqual(FALL);
  });
});

describe("useSelectTerm", () => {
  it("counts a saved term as saved when its answer cannot be read, reading the terms again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/terms/select", () => json({ terms: "?" }));
    backend.on("GET", "/api/terms", () => json({ ...LIST_RESPONSE, current_term: "1271" }));
    const queryClient = withTerms(LIST);
    const { result } = renderDataHook(() => ({ select: useSelectTerm(), selected: useSelectedTerm() }), { backend, queryClient });
    await act(() => result.current.select.mutateAsync("1271"));
    expect(result.current.selected).toEqual(WINTER);
  });

  it("counts it saved when the terms cannot be read again either, going by the list the student picked from", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const backend = createFakeBackend();
    backend.on("POST", "/api/terms/select", () => json({ ...LIST_RESPONSE, current_term: 1271 }));
    backend.on("GET", "/api/terms", () => json({ ...LIST_RESPONSE, current_term: 1271 }));
    const queryClient = withTerms(LIST);
    const { result } = renderDataHook(() => ({ select: useSelectTerm(), selected: useSelectedTerm() }), { backend, queryClient });
    await act(() => result.current.select.mutateAsync("1271"));
    expect(result.current.selected).toEqual(WINTER);
    expect(queryClient.getQueryData(termsQueryKey)).toEqual({ ...LIST, currentTermCode: "1271" });
  });

  it("saves the term on the server, then remembers it for this user and refetches term-keyed data", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/terms/select", () => json({ ...LIST_RESPONSE, current_term: "1271" }));
    const queryClient = withTerms(LIST);
    const { result } = renderDataHook(() => ({ select: useSelectTerm(), selected: useSelectedTerm() }), { backend, queryClient });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    expect(result.current.selected).toEqual(FALL);

    await act(() => result.current.select.mutateAsync("1271"));

    expect(backend.calls.map((call) => [call.method, call.path, call.body])).toEqual([["POST", "/api/terms/select", { term_code: "1271" }]]);
    expect(result.current.selected).toEqual(WINTER);
    expect(queryClient.getQueryData(termsQueryKey)).toEqual({ ...LIST, currentTermCode: "1271" });
    expect(window.localStorage.getItem("gq:user-a:term")).toContain('"1271"');
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      ["schedules"],
      ["watchlist"],
      ["courses", "sections"],
      ["courses", "seats"],
      ["courses", "detail"],
      ["courses", "search"],
    ]);
  });

  it("keeps the current term when the server refuses, with the refusal as a validation error", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/terms/select", () => json({ detail: "Term '1261' is not available" }, 400));
    const { result } = renderDataHook(() => ({ select: useSelectTerm(), selected: useSelectedTerm() }), {
      backend,
      queryClient: withTerms(LIST),
    });

    await act(async () => {
      await expect(result.current.select.mutateAsync("1261")).rejects.toMatchObject({ kind: "validation", status: 400 });
    });
    expect(result.current.selected).toEqual(FALL);
  });

  it("treats an answer that does not list the chosen term as a contract error", async () => {
    const backend = createFakeBackend();
    backend.on("POST", "/api/terms/select", () => json(selectResponse));
    const { result } = renderDataHook(() => useSelectTerm(), { backend });
    await act(async () => {
      await expect(result.current.mutateAsync("1999")).rejects.toMatchObject({ kind: "contract" });
    });
  });
});
