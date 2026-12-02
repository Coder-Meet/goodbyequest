import { isClerkAPIResponseError } from "@clerk/react/errors";
import { links } from "@/content/links";
import { AuthFlowError, type AuthFlowErrorCode } from "../flow";

/**
 * Every sentence the sign-in flow can show (FRONTEND-MAP 7.3, AU-16, AU-18, AU-21). Clerk's own
 * `message` and `longMessage` are never shown: some of them tell students to change settings in
 * the Clerk dashboard (BUG-18).
 */
export const authFlowMessages = {
  notReady: "Still loading, please try again in a moment.",
  noAttempt: "Enter your email address first.",
  codesUnavailable: `We can’t send sign-in codes right now. Please try again later or email ${links.contactEmail}.`,
  cannotFinishSignUp: `We couldn’t finish creating your account. Please email ${links.contactEmail}.`,
  cannotFinishSignIn: `We couldn’t finish signing you in. Please email ${links.contactEmail}.`,
  unexpectedStatus: "That didn’t work. Please request a new code.",
  invalidCode: "Invalid code. Please try again.",
  expiredCode: "This code has expired. Please request a new one.",
  tooManyWrongCodes: "Too many incorrect codes. Please request a new code and try again.",
  rateLimited: "Too many attempts. Please wait a few minutes and try again.",
  locked: "Too many attempts, so sign-in is locked for a while. Please try again later.",
  invalidEmail: "Please enter a valid email address.",
  notAllowed: `This email address can’t be used to sign in. If you think that’s a mistake, email ${links.contactEmail}.`,
  captcha: "We couldn’t confirm that you’re a person. Please reload the page and try again.",
  network: "We couldn’t reach the sign-in service. Check your connection and try again.",
  signUpInterrupted: "We lost the connection before your account was ready. Check your connection, then enter your email again.",
  alreadySignedIn: "You’re already signed in.",
  sessionMissing: "Your sign-in didn’t finish. Please enter your email again.",
  sendFailed: "We couldn’t send a code. Please try again.",
  resendFailed: "We couldn’t send a new code. Please try again.",
} as const;

/** Which call failed. The same unknown failure reads differently on each step. */
export type FlowStep = "start" | "resend" | "verify";

/** Clerk codes the flow acts on rather than only reporting. */
export const clerkCodes = {
  /** Sign-in: no account has this address. The flow starts a sign-up instead. */
  identifierNotFound: "form_identifier_not_found",
  /** Sign-up: an account has this address after all. The flow signs in instead. */
  identifierExists: "form_identifier_exists",
  /** Sign-up: the domain is reserved for enterprise SSO. Handled like `identifierExists`. */
  domainReservedForSaml: "oauth_email_domain_reserved_for_saml",
} as const;

/** Clerk's ways of saying "this browser is already signed in". */
const ALREADY_SIGNED_IN = new Set(["session_exists", "identifier_already_signed_in", "verification_already_verified"]);

const CLERK_NETWORK_ERRORS = new Set(["network_error", "clerk_offline"]);

/**
 * Clerk's "could not reach the server" errors. Checked by shape, not with Clerk's type guards:
 * the Clerk script is loaded from Clerk's CDN with its own copy of the error classes, and the
 * guards miss subclasses from another copy.
 */
export function isClerkNetworkError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "clerkError" in error &&
    error.clerkError === true &&
    "code" in error &&
    typeof error.code === "string" &&
    CLERK_NETWORK_ERRORS.has(error.code)
  );
}

interface Mapped {
  code: AuthFlowErrorCode;
  message: string;
}

const BY_CLERK_CODE: Readonly<Record<string, Mapped>> = {
  form_code_incorrect: { code: "invalid_code", message: authFlowMessages.invalidCode },
  verification_expired: { code: "expired_code", message: authFlowMessages.expiredCode },
  verification_failed: { code: "too_many_attempts", message: authFlowMessages.tooManyWrongCodes },
  too_many_requests: { code: "too_many_attempts", message: authFlowMessages.rateLimited },
  user_locked: { code: "too_many_attempts", message: authFlowMessages.locked },
  not_allowed_access: { code: "unknown", message: authFlowMessages.notAllowed },
  strategy_for_user_invalid: { code: "unknown", message: authFlowMessages.codesUnavailable },
};

const FALLBACK_BY_STEP: Readonly<Record<FlowStep, string>> = {
  start: authFlowMessages.sendFailed,
  resend: authFlowMessages.resendFailed,
  verify: authFlowMessages.invalidCode,
};

/** The first Clerk API error code on a thrown value, or null when it is not a Clerk API error. */
export function clerkErrorCode(error: unknown): string | null {
  return isClerkAPIResponseError(error) ? (error.errors[0]?.code ?? null) : null;
}

export function isAlreadySignedInError(error: unknown): boolean {
  const code = clerkErrorCode(error);
  return code !== null && ALREADY_SIGNED_IN.has(code);
}

function map(error: unknown, step: FlowStep): Mapped {
  if (isClerkAPIResponseError(error)) {
    const code = error.errors[0]?.code;
    const known = code === undefined ? undefined : BY_CLERK_CODE[code];
    if (known !== undefined) return known;
    if (code === "form_param_format_invalid") {
      // The only parameters the flow sends are the address and the code.
      return step === "verify"
        ? { code: "invalid_code", message: authFlowMessages.invalidCode }
        : { code: "unknown", message: authFlowMessages.invalidEmail };
    }
    if (code?.startsWith("captcha_")) return { code: "unknown", message: authFlowMessages.captcha };
    if (error.status === 429) return { code: "too_many_attempts", message: authFlowMessages.rateLimited };
  } else if (isClerkNetworkError(error)) {
    return { code: "unknown", message: authFlowMessages.network };
  }
  return { code: "unknown", message: FALLBACK_BY_STEP[step] };
}

/**
 * Turns whatever a Clerk call threw into an `AuthFlowError` with one of our own sentences. An
 * `AuthFlowError` passes through unchanged.
 */
export function toAuthFlowError(error: unknown, step: FlowStep): AuthFlowError {
  if (error instanceof AuthFlowError) return error;
  const { code, message } = map(error, step);
  return new AuthFlowError(code, message);
}
