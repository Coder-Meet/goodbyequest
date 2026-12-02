import { describe, expect, it } from "vitest";
import errorResponses from "@/demo/fixtures/authed/error-responses.json";
import chat from "@/demo/fixtures/chat.json";
import courseDetail404 from "@/demo/fixtures/course-detail-404.json";
import professor404 from "@/demo/fixtures/professor-404.json";
import professorInvalidId from "@/demo/fixtures/professor-invalid-id-422.json";
import courseNotFound from "@/demo/fixtures/public/course-not-found-404.json";
import schedule from "@/demo/fixtures/schedule.fixtures.json";
import watchlistSettings from "@/demo/fixtures/watchlist-settings.json";
import { ApiError, type ApiErrorKind, isApiError, userMessage } from "./errors";
import { errorFromResponse, parseErrorBody, parseRetryAfter } from "./responseErrors";
import { errorBodySchema } from "./schemas/common";

const ALL_KINDS: ApiErrorKind[] = [
  "network",
  "timeout",
  "aborted",
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "validation",
  "rate_limited",
  "quota",
  "server",
  "contract",
];
const SERVER_TEXT = "Traceback (most recent call last): NameError: name 'time' is not defined";

describe("ApiError", () => {
  it("carries what the caller needs to branch on", () => {
    const cause = new Error("socket hang up");
    const error = new ApiError({
      kind: "rate_limited",
      status: 429,
      code: "slow_down",
      serverMessage: "Too fast",
      retryAfterMs: 2000,
      fields: { email: "Required" },
      cause,
    });
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: "ApiError",
      kind: "rate_limited",
      status: 429,
      code: "slow_down",
      serverMessage: "Too fast",
      retryAfterMs: 2000,
      fields: { email: "Required" },
      cause,
    });
  });

  it("has no status when no response arrived, and keeps backend text out of its own message", () => {
    const error = new ApiError({ kind: "network", serverMessage: SERVER_TEXT });
    expect(error.status).toBeNull();
    expect(error.message).not.toContain(SERVER_TEXT);
  });

  it("is recognised by isApiError, and nothing else is", () => {
    expect(isApiError(new ApiError({ kind: "server" }))).toBe(true);
    expect(isApiError(new Error("server"))).toBe(false);
    expect(isApiError({ kind: "server" })).toBe(false);
  });
});

describe("userMessage", () => {
  it("uses the exact timeout sentence from the checklist (G-10)", () => {
    expect(userMessage(new ApiError({ kind: "timeout" }))).toBe("Request timed out. Please try again.");
  });

  it.each(["quota", "conflict", "not_found"] as const)("shows the backend’s text for %s", (kind) => {
    const text = "This thread has reached its 15-message limit.";
    expect(userMessage(new ApiError({ kind, serverMessage: `  ${text} ` }))).toBe(text);
  });

  it("curls the backend’s straight apostrophes in the text it shows, and leaves the rest of it as sent (lead ruling 13a)", () => {
    const text = "You've reached the 30-chat limit. Delete an old chat to start a new one.";
    expect(userMessage(new ApiError({ kind: "quota", serverMessage: text }))).toBe("You’ve reached the 30-chat limit. Delete an old chat to start a new one.");
    expect(userMessage(new ApiError({ kind: "not_found", serverMessage: "Course 'FAKE 999' not found" }))).toBe("Course 'FAKE 999' not found");
  });

  it("shows the backend’s text for a validation error only when it has a code", () => {
    const text = "This schedule belongs to a different term.";
    expect(userMessage(new ApiError({ kind: "validation", code: "term_mismatch", serverMessage: text }))).toBe(text);
    expect(userMessage(new ApiError({ kind: "validation", serverMessage: text }))).not.toBe(text);
  });

  it.each(ALL_KINDS.filter((kind) => !["quota", "conflict", "not_found"].includes(kind)))(
    "never leaks backend text for %s",
    (kind) => {
      const message = userMessage(new ApiError({ kind, serverMessage: SERVER_TEXT }));
      expect(message).not.toContain("Traceback");
      expect(message).toMatch(/\.$/);
    },
  );

  it.each(ALL_KINDS)("has a sentence of our own for %s when the backend sent no text", (kind) => {
    expect(userMessage(new ApiError({ kind, serverMessage: "   " }))).toMatch(/^[A-Z].+\.$/);
  });

  it.each([new Error("Failed to fetch"), "Load failed", { detail: { error: "x" } }, undefined, null])(
    "gives the generic sentence for a non-API value (%j)",
    (value) => {
      expect(userMessage(value)).toBe("Something went wrong. Please try again.");
    },
  );
});

/** Every JSON error body in the fixtures, with the status it came with. */
const ERROR_BODIES: [name: string, status: number, body: unknown][] = [
  ...Object.entries(errorResponses)
    .filter(([name]) => name !== "500-unhandled")
    .map(([name, { status, body }]): [string, number, unknown] => [`error-responses ${name}`, status, body]),
  ...chat["POST /api/chat/upload errors"].map(({ status, body }): [string, number, unknown] => [`chat upload ${status}`, status, body]),
  ...Object.entries(chat["429 responses (status 429)"]).map(([name, body]): [string, number, unknown] => [`chat 429 ${name}`, 429, body]),
  ...Object.entries(chat["404 responses"]).map(([name, body]): [string, number, unknown] => [`chat 404 ${name}`, 404, body]),
  ...Object.entries(schedule["error bodies"]).map(([name, body]): [string, number, unknown] => [
    `schedule ${name}`,
    Number(name.slice(0, 3)),
    body,
  ]),
  ["watchlist-settings terms 400", 400, watchlistSettings["POST /api/terms/select"]["400"]],
  ["watchlist-settings add 409", 409, watchlistSettings["POST /api/watchlist"]["409"]],
  ["watchlist-settings add 429", 429, watchlistSettings["POST /api/watchlist"]["429"]],
  ["watchlist-settings remove 404", 404, watchlistSettings["DELETE /api/watchlist/41"]["404"]],
  ["watchlist-settings notify 404", 404, watchlistSettings["POST /api/watchlist/41/notify"]["404"]],
  ["professor-404", 404, professor404],
  ["professor-invalid-id-422", 422, professorInvalidId],
  ["course-detail-404", 404, courseDetail404],
  ["public course-not-found-404", 404, courseNotFound],
];

describe("parseErrorBody", () => {
  it.each(ERROR_BODIES)("reads %s, a body the error schema accepts, into a message", (_name, _status, body) => {
    expect(errorBodySchema.safeParse(body).success).toBe(true);
    expect(parseErrorBody(JSON.stringify(body)).message).toEqual(expect.stringMatching(/\S/));
  });

  it("keeps the code of an object detail", () => {
    expect(parseErrorBody(JSON.stringify(errorResponses["400-term-mismatch"].body))).toEqual({
      code: "term_mismatch",
      message: "That section doesn't belong to this schedule's term (1271).",
    });
  });

  it("names the field of each validation problem, without the location prefix", () => {
    expect(parseErrorBody(JSON.stringify(professorInvalidId))).toEqual({
      message: "Input should be a valid integer, unable to parse string as an integer",
      fields: { professor_id: "Input should be a valid integer, unable to parse string as an integer" },
    });
    const nested = { detail: [{ loc: ["body", "changes", 0, "action"], msg: "Field required", type: "missing" }, { loc: ["body"], msg: "Bad body", type: "x" }] };
    expect(parseErrorBody(JSON.stringify(nested))).toEqual({ message: "Field required", fields: { "changes.0.action": "Field required" } });
  });

  it("is more forgiving than the contract schema, so a failure keeps what it can", () => {
    const codeOnly = { detail: { error: "thread_locked" } };
    const untypedIssue = { detail: [{ loc: ["body", "message"], msg: "Field required" }] };
    expect(errorBodySchema.safeParse(codeOnly).success).toBe(false);
    expect(errorBodySchema.safeParse(untypedIssue).success).toBe(false);
    expect(parseErrorBody(JSON.stringify(codeOnly))).toEqual({ code: "thread_locked", message: undefined });
    expect(parseErrorBody(JSON.stringify(untypedIssue))).toEqual({ message: "Field required", fields: { message: "Field required" } });
  });

  it.each([
    ["the plain-text 500", errorResponses["500-unhandled"].body],
    ["an HTML page", "<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>"],
    ["an empty body", ""],
    ["JSON without a detail", JSON.stringify({ error: { message: "proxy said no" } })],
    ["a detail of another shape", JSON.stringify({ detail: 42 })],
    ["a blank detail", JSON.stringify({ detail: "   " })],
    ["validation problems without messages", JSON.stringify({ detail: [{ loc: ["body"] }, "x"] })],
  ])("finds nothing in %s, without throwing", (_name, text) => {
    const details = parseErrorBody(text);
    expect(details.message).toBeUndefined();
    expect(details.code).toBeUndefined();
  });
});

describe("parseRetryAfter", () => {
  const NOW = Date.UTC(2026, 10, 19, 12, 0, 0);

  it.each([
    [null, undefined],
    ["0", 0],
    [" 12 ", 12_000],
    [new Date(NOW + 30_000).toUTCString(), 30_000],
    [new Date(NOW - 30_000).toUTCString(), 0],
    ["soon", undefined],
  ])("reads %j as %j ms", (header, expected) => {
    expect(parseRetryAfter(header, NOW)).toBe(expected);
  });
});

describe("errorFromResponse", () => {
  const headers = (entries: Record<string, string> = {}) => new Headers(entries);

  it.each([
    [400, {}, "validation"],
    [401, {}, "unauthorized"],
    [403, {}, "forbidden"],
    [404, {}, "not_found"],
    [408, {}, "timeout"],
    [409, {}, "conflict"],
    [413, {}, "validation"],
    [422, {}, "validation"],
    [429, {}, "quota"],
    [429, { "Retry-After": "3" }, "rate_limited"],
    [500, {}, "server"],
    [503, {}, "server"],
    [418, {}, "contract"],
  ] as const)("maps %i %j to %s", (status, entries, kind) => {
    expect(errorFromResponse(status, headers(entries), "")).toMatchObject({ kind, status });
  });

  it.each(ERROR_BODIES)("never puts raw or structured backend data on screen for %s", (_name, status, body) => {
    const error = errorFromResponse(status, headers(), JSON.stringify(body));
    const message = userMessage(error);
    expect(message).not.toMatch(/\[object Object\]|detail|\{|Traceback/);
    const allowListed = ["quota", "conflict", "not_found"].includes(error.kind) || (error.kind === "validation" && error.code !== undefined);
    if (allowListed) expect(message).toBe(error.serverMessage?.trim().replace(/([A-Za-z])'([A-Za-z])/g, "$1’$2"));
    else expect(message).not.toBe(error.serverMessage);
  });

  it("shows a size problem in our own words", () => {
    const { status, body } = errorResponses["413-upload-too-large"];
    expect(userMessage(errorFromResponse(status, headers(), JSON.stringify(body)))).toBe("That file is too large to upload.");
  });

  it("does not show the backend’s text for a 401 (it can hold exception text)", () => {
    const { status, body } = errorResponses["401-invalid-token"];
    expect(userMessage(errorFromResponse(status, headers(), JSON.stringify(body)))).toBe("Your session expired. Please sign in again.");
  });
});
