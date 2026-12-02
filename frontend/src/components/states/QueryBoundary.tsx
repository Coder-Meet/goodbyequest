import type { ReactNode } from "react";
import { isApiError } from "@/api/errors";
import { ErrorState } from "./ErrorState";

/** The parts of a TanStack Query result this needs; a `useQuery` result fits as it is. */
export type QueryLike<T> =
  | { status: "pending"; data?: undefined; error?: unknown; refetch: () => unknown }
  | { status: "error"; data?: T; error: unknown; refetch: () => unknown }
  | { status: "success"; data: T; error?: unknown; refetch: () => unknown };

/** How a failure with nothing on screen is drawn: the page's own sentence in the error row, or a whole drawing of its own. */
type ErrorDrawing =
  | {
      /**
       * What failed and what still works, as the page says it: "Couldn't load sections. Your plan and
       * your chats still work." A function receives the error, to name its cause (`userMessage`).
       */
      errorMessage: string | ((error: unknown) => string);
      error?: never;
    }
  | {
      /** Replaces the error row, for a page that draws its failure another way (an ErrorPanel). */
      error: (problem: { error: unknown; retry: () => void }) => ReactNode;
      errorMessage?: never;
    };

export type QueryBoundaryProps<T> = ErrorDrawing & {
  query: QueryLike<T>;
  /** A skeleton shaped like the content, with words saying what is loading. */
  loading: ReactNode;
  /** When the data has nothing in it to show. */
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  /** For an address that names nothing (a 404 from the server). */
  notFound?: ReactNode;
  children: (data: T) => ReactNode;
};

/**
 * The four outcomes of a request, each drawn (map 5.1 rule 3, 5.10): loading, data, empty, and an
 * error with Retry, in place. An error is never drawn as empty, and a failed refresh keeps the data
 * that is already on screen. Retry with nothing on screen sends the query back to pending (TanStack
 * clears the error when it refetches without data), so the loading state shows while it runs.
 */
export function QueryBoundary<T>({ query, loading, isEmpty, empty, notFound, error, errorMessage, children }: QueryBoundaryProps<T>) {
  if (query.status === "pending") return <>{loading}</>;

  if (query.status === "error" && query.data === undefined) {
    const retry = () => void query.refetch();
    if (notFound !== undefined && isApiError(query.error) && query.error.kind === "not_found") return <>{notFound}</>;
    if (error !== undefined) return <>{error({ error: query.error, retry })}</>;
    const message = typeof errorMessage === "function" ? errorMessage(query.error) : errorMessage;
    return <ErrorState message={message} onRetry={retry} />;
  }

  const data = query.data;
  if (data === undefined) return <>{loading}</>;
  if (isEmpty?.(data) === true && empty !== undefined) return <>{empty}</>;
  return <>{children(data)}</>;
}
