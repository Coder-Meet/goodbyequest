export type ApiErrorKind =
  | "network"
  | "timeout"
  | "aborted"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation"
  | "rate_limited"
  | "quota"
  | "server"
  | "contract";

export interface ApiErrorInit {
  kind: ApiErrorKind;
  /** HTTP status, or null when no response arrived. */
  status?: number | null;
  /** The backend's `detail.error`, for example "term_mismatch" or "thread_locked". */
  code?: string;
  /** The backend's own text. Logged; shown only where `userMessage` allows it. */
  serverMessage?: string;
  /** From a Retry-After header. */
  retryAfterMs?: number;
  /** Field name to problem, from a 422 response. */
  fields?: Record<string, string>;
  cause?: unknown;
}

/** The one error type the data layer throws. Callers branch on `kind` and `code`, never on text. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly code?: string;
  readonly serverMessage?: string;
  readonly retryAfterMs?: number;
  readonly fields?: Record<string, string>;

  constructor(init: ApiErrorInit) {
    // The message is for logs and stack traces. Screens get their text from userMessage().
    super(`API error: ${init.kind}${init.code === undefined ? "" : ` (${init.code})`}`, { cause: init.cause });
    this.name = "ApiError";
    this.kind = init.kind;
    this.status = init.status ?? null;
    this.code = init.code;
    this.serverMessage = init.serverMessage;
    this.retryAfterMs = init.retryAfterMs;
    this.fields = init.fields;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

const GENERIC_MESSAGE = "Something went wrong. Please try again.";

const OWN_MESSAGES: Record<ApiErrorKind, string> = {
  network: "Can’t reach the server. Check your connection and try again.",
  timeout: "Request timed out. Please try again.",
  aborted: "The request was cancelled.",
  unauthorized: "Your session expired. Please sign in again.",
  forbidden: "You don’t have access to that.",
  not_found: "We couldn’t find that.",
  conflict: "That conflicts with something that already exists.",
  validation: "That didn’t look right. Please check it and try again.",
  rate_limited: "Too many requests. Please wait a moment and try again.",
  quota: "You’ve reached a usage limit.",
  server: "Something went wrong on our side. Please try again.",
  contract: GENERIC_MESSAGE,
};

const PAYLOAD_TOO_LARGE = 413;
const FILE_TOO_LARGE_MESSAGE = "That file is too large to upload.";

/** Kinds whose backend text is written for users. A validation error counts only when it has a code. */
function showsServerMessage(error: ApiError): boolean {
  switch (error.kind) {
    case "quota":
    case "conflict":
    case "not_found":
      return true;
    case "validation":
      return error.code !== undefined;
    default:
      return false;
  }
}

/**
 * The only way error text reaches the screen. Backend text is passed through for the few kinds
 * where it is written for users; everything else, including anything that is not an ApiError,
 * gets one of our own sentences, so raw exceptions and "[object Object]" cannot leak.
 */
export function userMessage(error: unknown): string {
  if (!isApiError(error)) return GENERIC_MESSAGE;
  const serverMessage = error.serverMessage?.trim();
  // The backend types straight apostrophes; every one a student reads is curly (lead ruling 13a).
  if (showsServerMessage(error) && serverMessage) return serverMessage.replace(/([A-Za-z])'([A-Za-z])/g, "$1’$2");
  if (error.kind === "validation" && error.status === PAYLOAD_TOO_LARGE) return FILE_TOO_LARGE_MESSAGE;
  return OWN_MESSAGES[error.kind];
}
