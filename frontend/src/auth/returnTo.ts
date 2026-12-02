import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { routes } from "@/app/routes";

/**
 * Return-to after sign-in (AU-02, AU-27, BUG-23). The destination travels in the sign-in URL
 * (`/auth?redirect=/app/...`), never in storage, so it survives a reload of the sign-in page and
 * can never be inherited by the next person to use the tab.
 *
 * The value arrives in a URL anyone can craft, so only same-origin paths under /app/ are honoured.
 */

/** Where a student goes after signing in when there is no valid destination. */
export const DEFAULT_DESTINATION = routes.chat();

const APP_PREFIX = "/app/";
const MAX_LENGTH = 2048;
// Only the path, query and fragment of this base are used; its origin just has to be fixed.
const BASE = "https://in-app.invalid";

function hasUnsafeCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f || code === 0x5c /* backslash */) return true;
  }
  return false;
}

/**
 * The destination if it is a same-origin path under /app/, normalised; null otherwise. Rejected:
 * absolute and protocol-relative URLs, backslashes (browsers read "/\evil.com" as "//evil.com",
 * GHSA-wrjc-x8rr-h8h6), control characters, and paths that leave /app/ once "." and ".." segments
 * (including percent-encoded ones) are resolved.
 */
export function safeDestination(candidate: string | null | undefined): string | null {
  if (typeof candidate !== "string" || candidate.length > MAX_LENGTH) return null;
  if (!candidate.startsWith("/") || candidate.startsWith("//") || hasUnsafeCharacter(candidate)) return null;
  // Cannot throw: without control characters and backslashes, a value that starts with a single
  // "/" is parsed as a path against the base and never reaches host parsing, the part that fails.
  // For the same reason the origin check below cannot fail today; it stays as the backstop that
  // still holds if the pre-checks above are ever loosened.
  const url = new URL(candidate, BASE);
  if (url.origin !== BASE || !url.pathname.startsWith(APP_PREFIX)) return null;
  return url.pathname + url.search + url.hash;
}

/** The sign-in URL that brings the student back to `location` afterwards, when that is allowed. */
export function signInPathFor(location: { pathname: string; search: string; hash: string }): string {
  const destination = safeDestination(location.pathname + location.search + location.hash);
  return destination === null ? routes.auth() : routes.auth(destination);
}

/** Where to go after signing in, read from the sign-in page's query string. */
export function destinationAfterSignIn(search: string): string {
  return safeDestination(new URLSearchParams(search).get("redirect")) ?? DEFAULT_DESTINATION;
}

/** `destinationAfterSignIn` for the current location, for the sign-in page. */
export function useDestinationAfterSignIn(): string {
  const { search } = useLocation();
  return useMemo(() => destinationAfterSignIn(search), [search]);
}
