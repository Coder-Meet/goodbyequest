import type { z } from "zod";
import { ApiError, type ApiErrorKind } from "./errors";
import { errorFromResponse } from "./responseErrors";

/** What kind of call this is, which decides how long it may take (G-10). */
export type TimeoutClass = "default" | "live" | "ai" | "upload";

/**
 * Time budgets per call type, covering the token, the request and reading the body. `live` is for
 * calls that may wait on the UW API (sections, seats, course detail); `ai` is the server's 60 s
 * limit plus margin, so the client never gives up on an answer the server is about to send.
 */
export const TIMEOUT_BUDGET_MS: Readonly<Record<TimeoutClass, number>> = {
  default: 20_000,
  live: 30_000,
  ai: 70_000,
  upload: 60_000,
};

/**
 * `required`: send the session token, and fail without calling the server when there is none.
 * `optional`: send it when there is one (GET /api/terms answers with the user's saved term then).
 * `none`: public data (courses, professors), sent without waiting for a token (G-06).
 */
export type AuthMode = "required" | "optional" | "none";

export type TokenGetter = (options?: { forceRefresh?: boolean }) => Promise<string | null>;

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions<T> {
  method?: HttpMethod;
  /** Path below the base URL, with path parameters already encoded. */
  path: string;
  /** Null and undefined values are left out; the rest are encoded. */
  query?: Readonly<Record<string, QueryValue>>;
  /** Sent as JSON, or as it is for FormData (uploads). */
  body?: unknown;
  /** Validates the success body. Unknown keys are stripped; a mismatch is a `contract` error. */
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** The caller's cancellation (TanStack Query passes one to every query). */
  signal?: AbortSignal;
  timeout?: TimeoutClass;
  auth?: AuthMode;
}

export interface ApiClient {
  request<T>(options: RequestOptions<T>): Promise<T>;
}

export interface ApiClientConfig {
  /** Absolute origin requests go to, without a trailing slash. */
  baseUrl: string;
  /** The session's token. Called for every authenticated request; Clerk caches and refreshes it. */
  getToken: TokenGetter;
  /** Called once when the session is no longer accepted, even with a freshly minted token. */
  onUnauthorized: () => void;
  fetchImpl?: typeof fetch;
}

type StopReason = Extract<ApiErrorKind, "aborted" | "timeout">;

/** One request's time budget joined with the caller's cancellation. */
interface Deadline {
  signal: AbortSignal;
  reason: () => StopReason | null;
  /** Settles like `work`, unless the deadline passes or the caller cancels first. */
  guard: <T>(work: Promise<T>) => Promise<T>;
  dispose: () => void;
}

function startDeadline(callerSignal: AbortSignal | undefined, budgetMs: number): Deadline {
  const controller = new AbortController();
  let reason: StopReason | null = null;
  let rejectStopped: (error: ApiError) => void = () => undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    rejectStopped = reject;
  });
  // Nothing may be racing when the deadline passes; that is not an unhandled failure.
  stopped.catch(() => undefined);

  const stop = (why: StopReason) => {
    if (reason !== null) return;
    reason = why;
    controller.abort();
    rejectStopped(new ApiError({ kind: why }));
  };
  const onCallerAbort = () => stop("aborted");
  if (callerSignal?.aborted === true) stop("aborted");
  else callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => stop("timeout"), budgetMs);

  return {
    signal: controller.signal,
    reason: () => reason,
    guard: <T>(work: Promise<T>) =>
      Promise.race([work, stopped]).catch((cause: unknown) => {
        if (cause instanceof ApiError) throw cause;
        // A fetch that failed because we aborted it reports an AbortError; say why it was aborted.
        throw new ApiError({ kind: reason ?? "network", cause });
      }),
    dispose: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

/**
 * Shares forced token refreshes between requests (G-08). A request refused with a token from
 * before the latest refresh reuses that refresh, even one that has already finished; only a
 * request refused with a token from after it starts another.
 */
function createTokenSource(getToken: TokenGetter) {
  let generation = 0;
  let latest: { generation: number; token: Promise<string | null> } | null = null;
  let inFlight: Promise<string | null> | null = null;

  return {
    async current(): Promise<{ token: string | null; generation: number }> {
      const seen = generation;
      // While a refresh is running, wait for it rather than take a token that may be stale.
      return { token: await (inFlight ?? getToken()), generation: seen };
    },
    refresh(seen: number): Promise<string | null> {
      // `seen` equal to the latest generation means the refused token was minted by that refresh
      // or after it, so reusing it would replay a token the server has just refused.
      if (latest !== null && seen < latest.generation) return latest.token;
      generation += 1;
      const token = getToken({ forceRefresh: true });
      latest = { generation, token };
      inFlight = token;
      const clear = () => {
        if (inFlight === token) inFlight = null;
      };
      token.then(clear, clear);
      return token;
    },
  };
}

function buildUrl(baseUrl: string, path: string, query: RequestOptions<unknown>["query"]): URL {
  const url = new URL(`${baseUrl}${path}`);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined) url.searchParams.set(name, String(value));
  }
  return url;
}

/**
 * The cause of a `contract` error on a 2xx answer that held no JSON: an empty body its schema does
 * not allow, or text that is not JSON, usually an HTML page from a proxy or the SPA fallback. Such
 * an answer need not come from the API at all, so it says nothing about whether a write was done.
 */
export class NoJsonBody extends Error {
  constructor(options?: ErrorOptions) {
    super("The answer held no JSON.", options);
    this.name = "NoJsonBody";
  }
}

function parseSuccessBody<T>(bodyText: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, status: number, describe: string): T {
  const empty = bodyText.trim() === "";
  let body: unknown;
  try {
    body = empty ? undefined : JSON.parse(bodyText);
  } catch (cause) {
    console.error(`${describe} answered with a body that is not JSON.`);
    throw new ApiError({ kind: "contract", status, cause: new NoJsonBody({ cause }) });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success && empty) {
    console.error(`${describe} answered with an empty body.`);
    throw new ApiError({ kind: "contract", status, cause: new NoJsonBody() });
  }
  if (!parsed.success) {
    // Logged with the paths only; the values may be personal data. Never shown to the user.
    console.error(
      `${describe} answered with a body that does not match its schema:`,
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`),
    );
    throw new ApiError({ kind: "contract", status, cause: parsed.error });
  }
  return parsed.data;
}

/**
 * The one way the app calls the backend (map 5.5): token handling, time budgets, cancellation,
 * error mapping and response validation. It never retries on its own; the query layer does.
 */
export function createApiClient(config: ApiClientConfig): ApiClient {
  const fetchImpl: typeof fetch = config.fetchImpl ?? ((input, init) => fetch(input, init));
  const tokens = createTokenSource(config.getToken);
  let unauthorizedReported = false;

  const reportUnauthorized = () => {
    if (unauthorizedReported) return;
    unauthorizedReported = true;
    config.onUnauthorized();
  };

  async function request<T>(options: RequestOptions<T>): Promise<T> {
    const { method = "GET", path, body, schema, auth = "required" } = options;
    const describe = `${method} ${path}`;
    const deadline = startDeadline(options.signal, TIMEOUT_BUDGET_MS[options.timeout ?? "default"]);

    const send = (token: string | null) => {
      const headers = new Headers({ Accept: "application/json" });
      if (token !== null) headers.set("Authorization", `Bearer ${token}`);
      let payload: BodyInit | undefined;
      if (body instanceof FormData) payload = body;
      else if (body !== undefined) {
        headers.set("Content-Type", "application/json");
        payload = JSON.stringify(body);
      }
      return deadline.guard(
        fetchImpl(buildUrl(config.baseUrl, path, options.query), { method, headers, body: payload, signal: deadline.signal }),
      );
    };

    try {
      const stoppedEarly = deadline.reason();
      if (stoppedEarly !== null) throw new ApiError({ kind: stoppedEarly });

      const first = auth === "none" ? null : await deadline.guard(tokens.current());
      const token = first?.token ?? null;
      if (auth === "required" && token === null) {
        reportUnauthorized();
        throw new ApiError({ kind: "unauthorized" });
      }

      let response = await send(token);
      if (response.status === 401 && first !== null && token !== null) {
        // The body of a refused request is not needed; let the connection go.
        response.body?.cancel().catch(() => undefined);
        const fresh = await deadline.guard(tokens.refresh(first.generation));
        if (fresh === null) {
          reportUnauthorized();
          throw new ApiError({ kind: "unauthorized", status: response.status });
        }
        response = await send(fresh);
      }

      const bodyText = await deadline.guard(response.text());
      if (!response.ok) {
        const error = errorFromResponse(response.status, response.headers, bodyText);
        if (error.kind === "unauthorized" && auth !== "none") reportUnauthorized();
        throw error;
      }
      if (token !== null) unauthorizedReported = false;
      return parseSuccessBody(bodyText, schema, response.status, describe);
    } finally {
      deadline.dispose();
    }
  }

  return { request };
}
