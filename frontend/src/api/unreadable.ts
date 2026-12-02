import { NoJsonBody } from "./client";
import { type ApiError, isApiError } from "./errors";

/**
 * A 2xx answer whose JSON body does not match its schema (the client logged the mismatch to the
 * console and threw a `contract` error). For a write, the server did the work: only its answer is
 * unreadable. A 2xx that held no JSON at all is not one: it usually comes from a proxy or the SPA
 * fallback, so the request may never have reached the API.
 */
export function isUnreadableAnswer(error: unknown): error is ApiError {
  return (
    isApiError(error) &&
    error.kind === "contract" &&
    error.status !== null &&
    error.status >= 200 &&
    error.status < 300 &&
    !(error.cause instanceof NoJsonBody)
  );
}

/**
 * Runs a write, and when the server did it but answered with a body this client cannot read,
 * counts it as done rather than telling the student nothing changed (release rehearsal,
 * 2026-11-27: a section was saved while the screen said it had failed). `recover` supplies what
 * the caller needs instead, usually by reading the data again (`readAgain`); it must not throw
 * when that read fails too, because the write still happened.
 */
export async function evenIfUnreadable<T>(write: Promise<T>, recover: (error: ApiError) => T | Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (isUnreadableAnswer(error)) return recover(error);
    throw error;
  }
}

/**
 * Reads data again after a write whose answer could not be read; null when that read fails too.
 * A backend change usually reaches the write's answer and the read alike (the State 3 rehearsal's
 * null `total_credits` was in both), so the read failing is no sign the write did not happen. The
 * client has already logged a contract error to the console (decision 13e).
 */
export async function readAgain<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}
