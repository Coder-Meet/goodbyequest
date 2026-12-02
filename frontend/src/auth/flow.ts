/** Sign-in and sign-up with an emailed 6-digit code. Clerk and the demo fake both implement it. */
export interface EmailCodeFlow {
  /** False until the auth provider can accept `start`. */
  ready: boolean;
  /**
   * Sends the code, signing in when the address has an account and signing up when it does not.
   * Resolves only once the code has been sent. `mode` says which of the two it was.
   */
  start: (email: string) => Promise<{ mode: "signin" | "signup" }>;
  /** Sends a new code for the attempt `start` began. */
  resend: () => Promise<void>;
  /**
   * Checks the code and activates the session. `alreadySignedIn` means the provider reports that
   * this browser is signed in already (for example a second click on Verify).
   */
  verify: (code: string) => Promise<{ status: "complete" } | { status: "alreadySignedIn" }>;
}

export type AuthFlowErrorCode =
  /** The code is wrong. Stay on the code step. */
  | "invalid_code"
  /** The code has expired. Offer a new one. */
  | "expired_code"
  /** Too many attempts or too many wrong codes; the message says whether to wait. */
  | "too_many_attempts"
  /** The provider has not loaded yet, or `resend`/`verify` was called before `start`. */
  | "not_ready"
  /** The provider requires something the app cannot supply (a phone number, MFA, a session task). */
  | "needs_unsupported_field"
  /**
   * This attempt cannot go on, but starting again can work: the provider says the browser is
   * signed in without a usable session, or the connection dropped after the code was accepted.
   * Go back to the email step.
   */
  | "session_missing"
  | "unknown";

/**
 * What `start`, `resend` and `verify` reject with. Callers branch on `code`. `message` is written
 * for the student and is safe to show as it is.
 */
export class AuthFlowError extends Error {
  readonly code: AuthFlowErrorCode;

  constructor(code: AuthFlowErrorCode, message: string) {
    super(message);
    this.name = "AuthFlowError";
    this.code = code;
  }
}
