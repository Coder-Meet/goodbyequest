import { createStore } from "zustand/vanilla";
import type { AuthContextValue, AuthUser } from "@/auth/types";

/** The token every request of the demo student carries. The real backend rejects it. */
export const DEMO_TOKEN = "demo-token";

/** The demo student, signed in when a demo build starts. Its address passes the sign-in page's @uwaterloo.ca rule. */
export const DEMO_USER: AuthUser = {
  id: "demo-user",
  email: "demo.student@uwaterloo.ca",
  name: "Demo Student",
  avatarUrl: null,
};

/**
 * Who signs in with an address (the two-accounts journey, G-15): the demo student for their own
 * address, and for any other a new student of that address, whose account starts empty.
 */
export function demoUserFor(email: string): AuthUser {
  const address = email.trim().toLowerCase();
  return address === DEMO_USER.email ? DEMO_USER : { id: `demo-user:${address}`, email: address, name: null, avatarUrl: null };
}

const ACCOUNT_TOKEN_PREFIX = `${DEMO_TOKEN}.`;

/** The bearer token of a demo account: the demo student's, or one that names another account's address. */
export function demoTokenFor(user: AuthUser): string {
  return user.id === DEMO_USER.id ? DEMO_TOKEN : `${ACCOUNT_TOKEN_PREFIX}${user.email}`;
}

/** The account a token names: null for the demo student, an address for another account, undefined for a token that is not the demo's. */
export function accountOfToken(token: string): string | null | undefined {
  if (token === DEMO_TOKEN) return null;
  if (!token.startsWith(ACCOUNT_TOKEN_PREFIX) || token.length === ACCOUNT_TOKEN_PREFIX.length) return undefined;
  return token.slice(ACCOUNT_TOKEN_PREFIX.length);
}

export type DemoSessionStatus = AuthContextValue["status"];

interface DemoSessionState {
  signedIn: boolean;
  /** Holds the session in "loading", for tests of the screens shown before auth resolves. */
  loading: boolean;
  /** Who is signed in: the demo student, unless someone else signed in with their own address. */
  user: AuthUser;
}

/**
 * The fake session. Kept in memory only, so a reload signs the demo student back in. It lives
 * outside React because the provider and the email-code flow both change it.
 */
export const demoSession = createStore<DemoSessionState>(() => ({ signedIn: true, loading: false, user: DEMO_USER }));

export function sessionStatus({ signedIn, loading }: Pick<DemoSessionState, "signedIn" | "loading">): DemoSessionStatus {
  if (loading) return "loading";
  return signedIn ? "signedIn" : "signedOut";
}

/** Puts the session into one of the three states, as the demo student's. */
export function setDemoSession(status: DemoSessionStatus): void {
  demoSession.setState({ signedIn: status === "signedIn", loading: status === "loading", user: DEMO_USER });
}

/** Signs `user` in, as a completed email code does. */
export function signInDemoUser(user: AuthUser): void {
  demoSession.setState({ signedIn: true, loading: false, user });
}
