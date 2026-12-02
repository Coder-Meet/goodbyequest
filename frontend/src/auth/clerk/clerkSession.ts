import type { AuthContextValue, AuthUser } from "../types";
import { AUTOFILL_LAST_NAME, localPartOf } from "./autofill";

/** The fields of Clerk's user resource that the app shows. */
export interface ClerkUserFields {
  id: string;
  firstName: string | null;
  lastName: string | null;
  primaryEmailAddress: { emailAddress: string } | null;
  hasImage: boolean;
  imageUrl: string;
}

/** What `useAuth()` and `useUser()` report, reduced to what the adapter reads. */
export interface ClerkAuthSnapshot {
  isLoaded: boolean;
  /** Already false for a pending session: the adapter asks Clerk to treat pending as signed out. */
  isSignedIn: boolean | undefined;
  user: ClerkUserFields | null | undefined;
  getToken: (options?: { skipCache?: boolean }) => Promise<string | null>;
  signOut: (callback: () => void) => Promise<void>;
}

/**
 * A name worth showing, or null to show the email instead. Accounts made by the auto-fill have
 * the address's local part as first name and "." as last name; that is not a name.
 */
export function displayName(user: ClerkUserFields, email: string): string | null {
  const first = user.firstName?.trim() ?? "";
  const last = user.lastName?.trim() ?? "";
  const placeholderLast = last === "" || last === AUTOFILL_LAST_NAME;
  if (placeholderLast && first === localPartOf(email)) return null;
  const name = [first, placeholderLast ? "" : last].filter((part) => part !== "").join(" ");
  return name === "" ? null : name;
}

export function toAuthUser(user: ClerkUserFields): AuthUser {
  const email = user.primaryEmailAddress?.emailAddress ?? "";
  return {
    id: user.id,
    email,
    name: displayName(user, email),
    // Without an uploaded picture Clerk hands out a generated one; the app draws its own instead.
    avatarUrl: user.hasImage ? user.imageUrl : null,
  };
}

/**
 * Given to Clerk's `signOut`. With a callback Clerk runs it instead of redirecting to
 * `afterSignOutUrl`: the app navigates by itself, to "/" after a sign-out and back to /auth after
 * an expired session.
 */
export const noRedirect = (): void => undefined;

/**
 * Clerk's view of the session, adapted to the app's (FRONTEND-MAP 5.7). A session Clerk reports
 * before its user record has arrived is still loading.
 */
export function toAuthContextValue(snapshot: ClerkAuthSnapshot): AuthContextValue {
  const { isLoaded, isSignedIn, user, getToken, signOut } = snapshot;
  const signedInUser = isLoaded && isSignedIn === true && user ? toAuthUser(user) : null;
  const loading = !isLoaded || (isSignedIn === true && signedInUser === null);
  return {
    status: loading ? "loading" : signedInUser === null ? "signedOut" : "signedIn",
    user: signedInUser,
    // No token cache here: Clerk keeps the token fresh, and forceRefresh skips its cache (G-07, G-08).
    getToken: (options) => getToken(options?.forceRefresh === true ? { skipCache: true } : undefined),
    signOut: () => signOut(noRedirect),
  };
}
