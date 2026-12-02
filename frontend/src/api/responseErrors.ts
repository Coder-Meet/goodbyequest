/**
 * Turns a failed response into an ApiError (map 5.5, errors). Only the client uses this, so it
 * stays out of the first chunk every page loads, where `errors.ts` is.
 */
import { ApiError, type ApiErrorKind } from "./errors";
import { isRecord } from "./isRecord";

/** What an error body says, in the parts the app uses. */
interface ErrorBodyDetails {
  message?: string;
  code?: string;
  fields?: Record<string, string>;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Where FastAPI says a problem is: `["body", "message"]` is the field "message". */
const LOCATION_PREFIXES: ReadonlySet<unknown> = new Set(["body", "query", "path", "header", "cookie"]);

function fieldName(location: unknown): string | undefined {
  if (!Array.isArray(location)) return undefined;
  const parts: unknown[] = LOCATION_PREFIXES.has(location[0]) ? location.slice(1) : location;
  const name = parts.map(String).join(".");
  return name === "" ? undefined : name;
}

function fromValidationIssues(issues: readonly unknown[]): ErrorBodyDetails {
  const fields: Record<string, string> = {};
  let message: string | undefined;
  for (const issue of issues) {
    if (!isRecord(issue)) continue;
    const problem = text(issue.msg);
    const name = fieldName(issue.loc);
    if (problem === undefined) continue;
    message ??= problem;
    if (name !== undefined && !(name in fields)) fields[name] = problem;
  }
  return { message, fields };
}

/**
 * Reads a backend error body. Handled errors are `{"detail": ...}` where detail is a sentence,
 * a coded object `{error, message}` or FastAPI's list of validation problems. Anything else
 * (the plain-text 500, an HTML page from a proxy, an empty body) says nothing the app can use,
 * and is not an error here: the status alone decides.
 *
 * Deliberately more forgiving than `errorBodySchema`, which states the contract for the fixture
 * test: a failure path should still pick up a code without a message, or a validation message
 * without its `type`, rather than lose them to one missing key.
 */
export function parseErrorBody(bodyText: string): ErrorBodyDetails {
  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    // Not JSON: plain text or HTML. Nothing in it is meant for the user.
    return {};
  }
  const detail = isRecord(body) ? body.detail : undefined;
  if (typeof detail === "string") return { message: text(detail) };
  if (Array.isArray(detail)) return fromValidationIssues(detail);
  if (isRecord(detail)) return { message: text(detail.message), code: text(detail.error) };
  return {};
}

const DELAY_SECONDS = /^\d+$/;

/** Milliseconds to wait, from a Retry-After header in seconds or as an HTTP date. */
export function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (DELAY_SECONDS.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/**
 * The kind for an HTTP failure (map 5.5). A 429 is a rate limit only when it says when to try
 * again; every other 429 is a usage limit (AI limits, the watchlist limit) and is never retried.
 * A status the backend does not send for these calls is a contract problem.
 */
function kindForStatus(status: number, hasRetryAfter: boolean): ApiErrorKind {
  switch (status) {
    case 400:
    case 413:
    case 422:
      return "validation";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 408:
      return "timeout";
    case 409:
      return "conflict";
    case 429:
      return hasRetryAfter ? "rate_limited" : "quota";
    default:
      return status >= 500 ? "server" : "contract";
  }
}

/** The ApiError for a response that was not a success. */
export function errorFromResponse(status: number, headers: Headers, bodyText: string, now = Date.now()): ApiError {
  const { message, code, fields } = parseErrorBody(bodyText);
  const retryAfter = headers.get("Retry-After");
  return new ApiError({
    kind: kindForStatus(status, retryAfter !== null),
    status,
    code,
    serverMessage: message,
    retryAfterMs: parseRetryAfter(retryAfter, now),
    fields,
  });
}
