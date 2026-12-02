import type { ApiErrorKind } from "@/api";
import { formatClock } from "@/lib/format";

/** What went wrong, in words the page owns (never the server's text), by the error's kind. */
const WHAT_HAPPENED: Partial<Record<ApiErrorKind, string>> = {
  timeout: "The request timed out",
  network: "The server couldn’t be reached",
  server: "The server had a problem",
  rate_limited: "The server was busy",
  contract: "The server’s answer couldn’t be read",
};

/**
 * The failed course page's one line (DESIGN-SPEC m.7): what happened and when, then what is still
 * fine. "The request timed out at 15:24. Your schedules and watchlist are not affected."
 */
export function loadFailureSentence(kind: ApiErrorKind, at: Date): string {
  const happened = WHAT_HAPPENED[kind] ?? "The request failed";
  return `${happened} at ${formatClock(at)}. Your schedules and watchlist are not affected.`;
}
