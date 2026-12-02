import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { notify } from "@/lib/notify";
import { type ApiErrorKind, isApiError, userMessage } from "./errors";

declare module "@tanstack/react-query" {
  interface Register {
    /** `silent`: the caller shows its own message for a failure, so the cache shows none. */
    queryMeta: { silent?: boolean };
    mutationMeta: { silent?: boolean };
  }
}

const STALE_TIME_MS = 30_000;
const GC_TIME_MS = 5 * 60_000;
const MAX_RETRIES = 2;
const MAX_BACKOFF_MS = 8_000;
/** A Retry-After longer than this is not worth waiting for in the background. */
const MAX_RETRY_AFTER_MS = 30_000;
const JITTER_MS = 300;
/** The same toast is not shown twice within this window (a dozen refetches failing together). */
const TOAST_DEDUPE_MS = 5_000;

/** Failures that may be gone on a second attempt. Everything else would fail the same way again. */
const RETRYABLE: ReadonlySet<ApiErrorKind> = new Set(["network", "timeout", "server", "rate_limited"]);

/**
 * Failures that never get a cache-level toast: a cancellation is not a failure, and an expired
 * session gets one dialog (G-09), not one toast per request.
 */
const NEVER_TOASTED: ReadonlySet<ApiErrorKind> = new Set(["aborted", "unauthorized"]);

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  return failureCount < MAX_RETRIES && isApiError(error) && RETRYABLE.has(error.kind);
}

/** The server's Retry-After when it sent one, otherwise exponential back-off with a little jitter. */
export function queryRetryDelay(attempt: number, error: unknown): number {
  if (isApiError(error) && error.retryAfterMs !== undefined) return Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS);
  return Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS) + Math.random() * JITTER_MS;
}

function isToasted(error: unknown): boolean {
  return !(isApiError(error) && NEVER_TOASTED.has(error.kind));
}

/** `notify.error`, except that the same sentence is shown at most once per window. */
function createErrorToaster() {
  const shownAt = new Map<string, number>();
  return (error: unknown) => {
    const message = userMessage(error);
    const last = shownAt.get(message);
    const now = Date.now();
    if (last !== undefined && now - last < TOAST_DEDUPE_MS) return;
    shownAt.set(message, now);
    notify.error(error);
  };
}

/**
 * A query client with the app's defaults (map 5.5). Mutations never retry. A query that fails
 * while its data is on screen keeps the data and shows one toast; a query with nothing on screen
 * shows its error in place, so the cache stays quiet. A failed mutation shows a toast unless it
 * is marked `silent` because its caller shows the error itself.
 */
export function createQueryClient(): QueryClient {
  const toastError = createErrorToaster();
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (query.meta?.silent === true || query.state.data === undefined || !isToasted(error)) return;
        toastError(error);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.silent === true || !isToasted(error)) return;
        toastError(error);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        gcTime: GC_TIME_MS,
        retry: shouldRetryQuery,
        retryDelay: queryRetryDelay,
      },
      mutations: { retry: false },
    },
  });
}
