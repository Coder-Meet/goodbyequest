import type { SignInFirstFactor, SignInStatus, SignUpField, SignUpStatus } from "@clerk/react/types";
import { AuthFlowError, type EmailCodeFlow } from "../flow";
import { AUTOFILL_LAST_NAME, localPartOf } from "./autofill";
import {
  authFlowMessages,
  clerkCodes,
  clerkErrorCode,
  isAlreadySignedInError,
  isClerkNetworkError,
  toAuthFlowError,
} from "./clerkErrors";

// The parts of Clerk's legacy SignIn and SignUp resources (`@clerk/react/legacy`) that the flow
// uses. Clerk's own resources satisfy these; tests pass small fakes.

export interface ClerkSignInAttempt {
  readonly status: SignInStatus | null;
  readonly supportedFirstFactors: readonly SignInFirstFactor[] | null;
  readonly createdSessionId: string | null;
  prepareFirstFactor(params: { strategy: "email_code"; emailAddressId: string }): Promise<ClerkSignInAttempt>;
  attemptFirstFactor(params: { strategy: "email_code"; code: string }): Promise<ClerkSignInAttempt>;
}

export interface ClerkSignUpAttempt {
  readonly status: SignUpStatus | null;
  readonly missingFields: readonly SignUpField[];
  readonly createdSessionId: string | null;
  prepareEmailAddressVerification(params: { strategy: "email_code" }): Promise<ClerkSignUpAttempt>;
  attemptEmailAddressVerification(params: { code: string }): Promise<ClerkSignUpAttempt>;
  update(params: SignUpFill): Promise<ClerkSignUpAttempt>;
}

interface SignUpFill {
  firstName?: string;
  lastName?: string;
  username?: string;
}

/** The session Clerk holds. "pending" is a session that still has a task to finish in Clerk. */
export type ClerkSessionState = "active" | "pending" | "none";

/** Everything the flow needs from a loaded Clerk instance. */
export interface ClerkFlowSource {
  signIn: { create(params: { identifier: string }): Promise<ClerkSignInAttempt> };
  signUp: { create(params: { emailAddress: string }): Promise<ClerkSignUpAttempt> };
  setActive(params: { session: string }): Promise<void>;
  /** Read at the moment of the call, not when the source was built. */
  sessionState(): ClerkSessionState;
  /** Ends the session Clerk holds, without navigating anywhere. */
  endSession(): Promise<void>;
}

/** The attempt `start` began; `resend` and `verify` continue it. */
type Attempt =
  | { mode: "signin"; email: string; emailAddressId: string; resource: ClerkSignInAttempt }
  | { mode: "signup"; email: string; resource: ClerkSignUpAttempt };

/** Sign-in statuses that mean Clerk wants a step this app has no screen for (MFA, a new password). */
const UNSUPPORTED_SIGN_IN_STEPS: ReadonlySet<SignInStatus> = new Set([
  "needs_second_factor",
  "needs_new_password",
  "needs_client_trust",
  "needs_protect_check",
]);

const USERNAME_SUFFIX_LENGTH = 4;
const USERNAME_MAX_LENGTH = 64;
const BASE36 = "abcdefghijklmnopqrstuvwxyz0123456789";

function randomSuffix(): string {
  // Modulo bias over 36 symbols does not matter: the suffix only has to make a clash unlikely.
  const bytes = crypto.getRandomValues(new Uint8Array(USERNAME_SUFFIX_LENGTH));
  return Array.from(bytes, (byte) => BASE36.charAt(byte % BASE36.length)).join("");
}

/**
 * A username Clerk accepts, made from the address: the local part with anything but letters,
 * digits, "-" and "_" replaced, plus four random characters so two similar addresses do not clash.
 */
export function usernameFor(localPart: string): string {
  const base = localPart.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  return base.slice(0, USERNAME_MAX_LENGTH - USERNAME_SUFFIX_LENGTH) + randomSuffix();
}

function emailCodeFactorId(factors: readonly SignInFirstFactor[] | null): string | null {
  for (const factor of factors ?? []) {
    if (factor.strategy === "email_code") return factor.emailAddressId;
  }
  return null;
}

async function sendSignInCode(source: ClerkFlowSource, email: string): Promise<Attempt> {
  const created = await source.signIn.create({ identifier: email });
  const emailAddressId = emailCodeFactorId(created.supportedFirstFactors);
  if (emailAddressId === null) throw new AuthFlowError("unknown", authFlowMessages.codesUnavailable);
  const resource = await created.prepareFirstFactor({ strategy: "email_code", emailAddressId });
  return { mode: "signin", email, emailAddressId, resource };
}

async function sendSignUpCode(source: ClerkFlowSource, email: string): Promise<Attempt> {
  const created = await source.signUp.create({ emailAddress: email });
  const resource = await created.prepareEmailAddressVerification({ strategy: "email_code" });
  return { mode: "signup", email, resource };
}

/** Sign up, or sign in once if Clerk says the address has an account after all. */
async function sendSignUpOrSignInCode(source: ClerkFlowSource, email: string): Promise<Attempt> {
  try {
    return await sendSignUpCode(source, email);
  } catch (error) {
    const code = clerkErrorCode(error);
    if (code !== clerkCodes.identifierExists && code !== clerkCodes.domainReservedForSaml) throw error;
  }
  // Nothing has been reported to the student yet: a code is "sent" only once this resolves (BUG-26).
  return sendSignInCode(source, email);
}

/**
 * Fills what Clerk asks for after the address is verified (AU-15): first name from the address,
 * a placeholder last name, a generated username. Anything else (a phone number, a password,
 * accepting legal terms) is something only the student could give, so the flow stops (AU-16).
 */
async function completeSignUp(attempt: ClerkSignUpAttempt, email: string): Promise<string> {
  const cannotFinish = () => new AuthFlowError("needs_unsupported_field", authFlowMessages.cannotFinishSignUp);
  if (attempt.missingFields.length === 0) throw cannotFinish();

  const localPart = localPartOf(email);
  const fill: SignUpFill = {};
  for (const field of attempt.missingFields) {
    if (field === "first_name") fill.firstName = localPart;
    else if (field === "last_name") fill.lastName = AUTOFILL_LAST_NAME;
    else if (field === "username") fill.username = usernameFor(localPart);
    else throw cannotFinish();
  }

  let completed: ClerkSignUpAttempt;
  try {
    completed = await attempt.update(fill);
  } catch (error) {
    // No account exists yet, so after a dropped connection a fresh sign-up from the email step works.
    if (isClerkNetworkError(error)) throw new AuthFlowError("session_missing", authFlowMessages.signUpInterrupted);
    // Clerk refused a value the app chose; there is nothing the student could change.
    throw cannotFinish();
  }
  if (completed.status !== "complete" || completed.createdSessionId === null) throw cannotFinish();
  return completed.createdSessionId;
}

async function endSessionQuietly(source: ClerkFlowSource): Promise<void> {
  try {
    await source.endSession();
  } catch {
    // Best effort: the student sees the same message either way, and the next attempt that
    // meets the leftover session ends it again.
  }
}

/**
 * The Clerk email-code flow (FRONTEND-MAP 5.7): sign in, falling back to sign up for a new
 * address; the `missing_requirements` auto-fill; every Clerk error mapped to a sentence of our
 * own. `getSource` returns null until Clerk has loaded and is read on every call, so the flow
 * always works against the current Clerk state. The result has no `ready`: the hook that owns
 * the flow adds it.
 */
export function createClerkEmailCodeFlow(getSource: () => ClerkFlowSource | null): Omit<EmailCodeFlow, "ready"> {
  let attempt: Attempt | null = null;

  function requireSource(): ClerkFlowSource {
    const source = getSource();
    if (source === null) throw new AuthFlowError("not_ready", authFlowMessages.notReady);
    return source;
  }

  function requireAttempt(): Attempt {
    if (attempt === null) throw new AuthFlowError("not_ready", authFlowMessages.noAttempt);
    return attempt;
  }

  /** Ends the attempt and rejects: the student has to start again from the email step. */
  function stop(code: "needs_unsupported_field" | "session_missing", message: string): never {
    attempt = null;
    throw new AuthFlowError(code, message);
  }

  /**
   * Clerk says the browser is signed in already (AU-17). That counts only with an active
   * session. A pending one is ended so the next attempt starts clean, and the student goes back
   * to the email step: never into the app without a session, so no loop between /auth and /app.
   */
  async function requireActiveSession(source: ClerkFlowSource): Promise<void> {
    const state = source.sessionState();
    if (state === "active") return;
    if (state === "pending") await endSessionQuietly(source);
    stop("session_missing", authFlowMessages.sessionMissing);
  }

  /** Makes the new session current, and refuses one that Clerk left pending (BUG-22). */
  async function activate(source: ClerkFlowSource, sessionId: string): Promise<void> {
    try {
      await source.setActive({ session: sessionId });
    } catch {
      // The code was accepted, so this attempt cannot be repeated; starting again is the way on.
      stop("session_missing", authFlowMessages.sessionMissing);
    }
    // Only a session Clerk positively reports as pending is refused. Treating a session that is
    // simply not visible yet as missing would sign the student straight back out.
    if (source.sessionState() === "pending") {
      await endSessionQuietly(source);
      stop("needs_unsupported_field", authFlowMessages.cannotFinishSignIn);
    }
    attempt = null;
  }

  async function verifySignIn(current: Extract<Attempt, { mode: "signin" }>, code: string): Promise<string> {
    const result = await current.resource.attemptFirstFactor({ strategy: "email_code", code });
    current.resource = result;
    if (result.status === "complete" && result.createdSessionId !== null) return result.createdSessionId;
    if (result.status !== null && UNSUPPORTED_SIGN_IN_STEPS.has(result.status)) {
      stop("needs_unsupported_field", authFlowMessages.cannotFinishSignIn);
    }
    // The attempt is kept, so "request a new code" can continue it.
    throw new AuthFlowError("unknown", authFlowMessages.unexpectedStatus);
  }

  async function verifySignUp(current: Extract<Attempt, { mode: "signup" }>, code: string): Promise<string> {
    const result = await current.resource.attemptEmailAddressVerification({ code });
    current.resource = result;
    if (result.status === "missing_requirements") {
      // The address is verified now; this attempt can be finished but not repeated.
      attempt = null;
      return completeSignUp(result, current.email);
    }
    if (result.status === "complete" && result.createdSessionId !== null) return result.createdSessionId;
    throw new AuthFlowError("unknown", authFlowMessages.unexpectedStatus);
  }

  return {
    async start(rawEmail) {
      const source = requireSource();
      const email = rawEmail.trim().toLowerCase();
      attempt = null;
      try {
        let started: Attempt;
        try {
          started = await sendSignInCode(source, email);
        } catch (error) {
          if (clerkErrorCode(error) !== clerkCodes.identifierNotFound) throw error;
          started = await sendSignUpOrSignInCode(source, email);
        }
        attempt = started;
        return { mode: started.mode };
      } catch (error) {
        if (!isAlreadySignedInError(error)) throw toAuthFlowError(error, "start");
        await requireActiveSession(source);
        // A session exists after all, so the sign-in page is about to leave for the app (AU-02).
        throw new AuthFlowError("unknown", authFlowMessages.alreadySignedIn);
      }
    },

    async resend() {
      requireSource();
      const current = requireAttempt();
      try {
        if (current.mode === "signin") {
          current.resource = await current.resource.prepareFirstFactor({
            strategy: "email_code",
            emailAddressId: current.emailAddressId,
          });
        } else {
          current.resource = await current.resource.prepareEmailAddressVerification({ strategy: "email_code" });
        }
      } catch (error) {
        throw toAuthFlowError(error, "resend");
      }
    },

    async verify(code) {
      const source = requireSource();
      const current = requireAttempt();
      try {
        const sessionId = current.mode === "signin" ? await verifySignIn(current, code) : await verifySignUp(current, code);
        await activate(source, sessionId);
        return { status: "complete" };
      } catch (error) {
        if (!isAlreadySignedInError(error)) throw toAuthFlowError(error, "verify");
        await requireActiveSession(source);
        attempt = null;
        return { status: "alreadySignedIn" };
      }
    },
  };
}
