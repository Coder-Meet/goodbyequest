import { ClerkAPIResponseError } from "@clerk/react/errors";
import type { SignInFirstFactor, SignInStatus, SignUpField, SignUpStatus } from "@clerk/react/types";
import { vi } from "vitest";
import type { ClerkFlowSource, ClerkSessionState, ClerkSignInAttempt, ClerkSignUpAttempt } from "../clerkEmailCodeFlow";

// Test support for the Clerk email-code flow: a small Clerk that behaves like the real one on
// the paths the flow uses, with every call a mock a test can inspect or override. Errors are the
// real Clerk error class. Only test files import this.

export const EXISTING_EMAIL = "existing@uwaterloo.ca";
export const NEW_EMAIL = "new.student+cs@uwaterloo.ca";
export const VALID_CODE = "424242";
export const NEW_SESSION_ID = "sess_new";

/** What Clerk throws for a refused request, with the developer-facing text Clerk really sends. */
export function clerkApiError(code: string, status = 422): ClerkAPIResponseError {
  return new ClerkAPIResponseError("Clerk request failed", {
    data: [
      {
        code,
        message: `Clerk message for ${code}`,
        long_message: "Check your Clerk dashboard settings → User & Auth.",
      },
    ],
    status,
  });
}

const emailCodeFactor = (email: string): SignInFirstFactor => ({
  strategy: "email_code",
  emailAddressId: `idn_${email}`,
  safeIdentifier: email,
});

export function createFakeClerk({ accounts = [EXISTING_EMAIL] }: { accounts?: string[] } = {}) {
  let session: ClerkSessionState = "none";
  /** One entry per code Clerk e-mailed: "signin:<email>" or "signup:<email>". */
  const sentCodes: string[] = [];

  function signInAttempt(
    email: string,
    fields: { status?: SignInStatus | null; factors?: SignInFirstFactor[] | null; createdSessionId?: string | null } = {},
  ): ClerkSignInAttempt {
    return {
      status: fields.status ?? "needs_first_factor",
      supportedFirstFactors: fields.factors === undefined ? [emailCodeFactor(email)] : fields.factors,
      createdSessionId: fields.createdSessionId ?? null,
      prepareFirstFactor: (params) => clerk.prepareFirstFactor(email, params),
      attemptFirstFactor: (params) => clerk.attemptFirstFactor(email, params),
    };
  }

  function signUpAttempt(
    email: string,
    fields: { status?: SignUpStatus | null; missingFields?: SignUpField[]; createdSessionId?: string | null } = {},
  ): ClerkSignUpAttempt {
    return {
      status: fields.status ?? "missing_requirements",
      missingFields: fields.missingFields ?? [],
      createdSessionId: fields.createdSessionId ?? null,
      prepareEmailAddressVerification: () => clerk.prepareEmailAddressVerification(email),
      attemptEmailAddressVerification: (params) => clerk.attemptEmailAddressVerification(email, params),
      update: (params) => clerk.update(email, params),
    };
  }

  const clerk = {
    signInCreate: vi.fn((params: { identifier: string }): Promise<ClerkSignInAttempt> => {
      if (!accounts.includes(params.identifier)) return Promise.reject(clerkApiError("form_identifier_not_found"));
      return Promise.resolve(signInAttempt(params.identifier));
    }),
    prepareFirstFactor: vi.fn<
      (email: string, params: { strategy: "email_code"; emailAddressId: string }) => Promise<ClerkSignInAttempt>
    >((email) => {
      sentCodes.push(`signin:${email}`);
      return Promise.resolve(signInAttempt(email));
    }),
    attemptFirstFactor: vi.fn((email: string, params: { code: string }): Promise<ClerkSignInAttempt> => {
      if (params.code !== VALID_CODE) return Promise.reject(clerkApiError("form_code_incorrect"));
      return Promise.resolve(signInAttempt(email, { status: "complete", createdSessionId: NEW_SESSION_ID }));
    }),
    signUpCreate: vi.fn((params: { emailAddress: string }): Promise<ClerkSignUpAttempt> => {
      if (accounts.includes(params.emailAddress)) return Promise.reject(clerkApiError("form_identifier_exists"));
      return Promise.resolve(signUpAttempt(params.emailAddress));
    }),
    prepareEmailAddressVerification: vi.fn((email: string): Promise<ClerkSignUpAttempt> => {
      sentCodes.push(`signup:${email}`);
      return Promise.resolve(signUpAttempt(email));
    }),
    attemptEmailAddressVerification: vi.fn((email: string, params: { code: string }): Promise<ClerkSignUpAttempt> => {
      if (params.code !== VALID_CODE) return Promise.reject(clerkApiError("form_code_incorrect"));
      return Promise.resolve(signUpAttempt(email, { status: "complete", createdSessionId: NEW_SESSION_ID }));
    }),
    update: vi.fn<
      (email: string, params: { firstName?: string; lastName?: string; username?: string }) => Promise<ClerkSignUpAttempt>
    >((email) => Promise.resolve(signUpAttempt(email, { status: "complete", createdSessionId: NEW_SESSION_ID }))),
    setActive: vi.fn<(params: { session: string }) => Promise<void>>(() => {
      session = "active";
      return Promise.resolve();
    }),
    endSession: vi.fn((): Promise<void> => {
      session = "none";
      return Promise.resolve();
    }),
  };

  const source: ClerkFlowSource = {
    signIn: { create: (params) => clerk.signInCreate(params) },
    signUp: { create: (params) => clerk.signUpCreate(params) },
    setActive: (params) => clerk.setActive(params),
    sessionState: () => session,
    endSession: () => clerk.endSession(),
  };

  return {
    ...clerk,
    source,
    sentCodes,
    signInAttempt,
    signUpAttempt,
    session: () => session,
    setSession: (state: ClerkSessionState) => {
      session = state;
    },
  };
}

export type FakeClerk = ReturnType<typeof createFakeClerk>;
