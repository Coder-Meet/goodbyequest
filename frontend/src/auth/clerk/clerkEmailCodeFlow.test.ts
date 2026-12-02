import { ClerkRuntimeError } from "@clerk/react/errors";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { AuthFlowError, type EmailCodeFlow } from "../flow";
import { createClerkEmailCodeFlow, usernameFor } from "./clerkEmailCodeFlow";
import { authFlowMessages } from "./clerkErrors";
import {
  clerkApiError,
  createFakeClerk,
  EXISTING_EMAIL,
  type FakeClerk,
  NEW_EMAIL,
  NEW_SESSION_ID,
  VALID_CODE,
} from "./testing/fakeClerk";

let clerk: FakeClerk;
let loaded: boolean;
let flow: Omit<EmailCodeFlow, "ready">;
let consoleSpies: MockInstance[];

beforeEach(() => {
  clerk = createFakeClerk();
  loaded = true;
  flow = createClerkEmailCodeFlow(() => (loaded ? clerk.source : null));
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
});

afterEach(() => {
  // AU-25: nothing about a sign-in attempt (the address, Clerk's objects) reaches the console.
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
});

/** The AuthFlowError a step rejected with. Fails the test if it resolved instead. */
async function rejection(step: Promise<unknown>): Promise<AuthFlowError> {
  const error = await step.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof AuthFlowError)) throw new Error(`Expected an AuthFlowError, got ${String(error)}`);
  return error;
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

describe("start", () => {
  it("refuses politely before Clerk has loaded, and calls nothing (AU-21)", async () => {
    loaded = false;
    const error = await rejection(flow.start(EXISTING_EMAIL));
    expect(error).toMatchObject({ code: "not_ready", message: "Still loading, please try again in a moment." });
    expect(clerk.signInCreate).not.toHaveBeenCalled();
  });

  it("signs in an existing account with the address trimmed and lower-cased (AU-08, AU-09)", async () => {
    await expect(flow.start("  Existing@UWaterloo.CA ")).resolves.toEqual({ mode: "signin" });
    expect(clerk.signInCreate).toHaveBeenCalledWith({ identifier: EXISTING_EMAIL });
    expect(clerk.prepareFirstFactor).toHaveBeenCalledWith(EXISTING_EMAIL, {
      strategy: "email_code",
      emailAddressId: `idn_${EXISTING_EMAIL}`,
    });
    expect(clerk.signUpCreate).not.toHaveBeenCalled();
    expect(clerk.sentCodes).toEqual([`signin:${EXISTING_EMAIL}`]);
  });

  it("starts a sign-up by itself when Clerk has no such account (AU-09)", async () => {
    await expect(flow.start(NEW_EMAIL)).resolves.toEqual({ mode: "signup" });
    expect(clerk.signUpCreate).toHaveBeenCalledWith({ emailAddress: NEW_EMAIL });
    expect(clerk.sentCodes).toEqual([`signup:${NEW_EMAIL}`]);
  });

  it("resolves only once Clerk confirms the code was sent (AU-09, AU-24)", async () => {
    const sending = deferred<Awaited<ReturnType<FakeClerk["prepareFirstFactor"]>>>();
    clerk.prepareFirstFactor.mockReturnValueOnce(sending.promise);
    let settled = false;
    const started = flow.start(EXISTING_EMAIL).then((result) => {
      settled = true;
      return result;
    });

    await vi.waitFor(() => expect(clerk.prepareFirstFactor).toHaveBeenCalled());
    expect(settled).toBe(false);
    sending.resolve(clerk.signInAttempt(EXISTING_EMAIL));
    await expect(started).resolves.toEqual({ mode: "signin" });
  });

  it.each(["form_identifier_exists", "oauth_email_domain_reserved_for_saml"])(
    "signs in instead when the sign-up finds the account exists after all (%s)",
    async (code) => {
      clerk.signInCreate.mockRejectedValueOnce(clerkApiError("form_identifier_not_found"));
      clerk.signUpCreate.mockRejectedValueOnce(clerkApiError(code));

      await expect(flow.start(EXISTING_EMAIL)).resolves.toEqual({ mode: "signin" });
      expect(clerk.signInCreate).toHaveBeenCalledTimes(2);
      expect(clerk.sentCodes).toEqual([`signin:${EXISTING_EMAIL}`]);
    },
  );

  it("does not report a code as sent when that second sign-in fails too (BUG-26, AU-24)", async () => {
    clerk.signInCreate
      .mockRejectedValueOnce(clerkApiError("form_identifier_not_found"))
      .mockRejectedValueOnce(clerkApiError("too_many_requests", 429));
    clerk.signUpCreate.mockRejectedValueOnce(clerkApiError("form_identifier_exists"));

    const error = await rejection(flow.start(EXISTING_EMAIL));

    expect(error).toMatchObject({ code: "too_many_attempts", message: authFlowMessages.rateLimited });
    expect(error.message).not.toMatch(/sent/i);
    expect(clerk.sentCodes).toEqual([]);
  });

  it("explains, for a student, when the account cannot receive codes (7.3)", async () => {
    clerk.signInCreate.mockResolvedValueOnce(clerk.signInAttempt(EXISTING_EMAIL, { factors: [] }));
    const error = await rejection(flow.start(EXISTING_EMAIL));
    expect(error).toMatchObject({
      code: "unknown",
      message: "We can’t send sign-in codes right now. Please try again later or email meet@goodbyequest.com.",
    });
    expect(clerk.sentCodes).toEqual([]);
  });

  it("handles an account whose factors Clerk does not list", async () => {
    clerk.signInCreate.mockResolvedValueOnce(clerk.signInAttempt(EXISTING_EMAIL, { factors: null }));
    expect(await rejection(flow.start(EXISTING_EMAIL))).toMatchObject({ message: authFlowMessages.codesUnavailable });
  });

  it("maps other sign-in failures without trying a sign-up", async () => {
    clerk.signInCreate.mockRejectedValueOnce(clerkApiError("not_allowed_access", 403));
    const error = await rejection(flow.start(EXISTING_EMAIL));
    expect(error).toMatchObject({ code: "unknown", message: authFlowMessages.notAllowed });
    expect(clerk.signUpCreate).not.toHaveBeenCalled();
  });

  it("maps sign-up failures", async () => {
    clerk.signUpCreate.mockRejectedValueOnce(clerkApiError("captcha_invalid"));
    expect(await rejection(flow.start(NEW_EMAIL))).toMatchObject({ code: "unknown", message: authFlowMessages.captcha });
  });

  it("reports a failure to send the code with our own sentence", async () => {
    clerk.prepareEmailAddressVerification.mockRejectedValueOnce(clerkApiError("brand_new_code"));
    expect(await rejection(flow.start(NEW_EMAIL))).toMatchObject({ code: "unknown", message: authFlowMessages.sendFailed });
  });

  describe("when Clerk says this browser is already signed in (AU-17)", () => {
    it("lets an active session take the student into the app", async () => {
      clerk.setSession("active");
      clerk.signInCreate.mockRejectedValueOnce(clerkApiError("session_exists"));
      const error = await rejection(flow.start(EXISTING_EMAIL));
      expect(error).toMatchObject({ code: "unknown", message: authFlowMessages.alreadySignedIn });
      expect(clerk.endSession).not.toHaveBeenCalled();
    });

    it("ends a pending session and sends the student back to the email step (BUG-22, BUG-26)", async () => {
      clerk.setSession("pending");
      clerk.signInCreate.mockRejectedValueOnce(clerkApiError("session_exists"));

      const error = await rejection(flow.start(EXISTING_EMAIL));

      expect(error).toMatchObject({ code: "session_missing", message: authFlowMessages.sessionMissing });
      expect(clerk.endSession).toHaveBeenCalledTimes(1);
      // The next attempt starts clean.
      await expect(flow.start(EXISTING_EMAIL)).resolves.toEqual({ mode: "signin" });
    });

    it("sends the student back to the email step when there is no session at all", async () => {
      clerk.signUpCreate.mockRejectedValueOnce(clerkApiError("identifier_already_signed_in"));
      const error = await rejection(flow.start(NEW_EMAIL));
      expect(error).toMatchObject({ code: "session_missing" });
      expect(clerk.endSession).not.toHaveBeenCalled();
    });
  });

  it("abandons the previous attempt", async () => {
    await flow.start(EXISTING_EMAIL);
    clerk.signInCreate.mockRejectedValueOnce(clerkApiError("too_many_requests", 429));
    await rejection(flow.start(EXISTING_EMAIL));

    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready", message: authFlowMessages.noAttempt });
  });
});

describe("resend (AU-20)", () => {
  it("needs a started attempt", async () => {
    expect(await rejection(flow.resend())).toMatchObject({ code: "not_ready", message: authFlowMessages.noAttempt });
  });

  it("needs Clerk", async () => {
    await flow.start(EXISTING_EMAIL);
    loaded = false;
    expect(await rejection(flow.resend())).toMatchObject({ code: "not_ready", message: authFlowMessages.notReady });
  });

  it("sends a new sign-in code to the same address", async () => {
    await flow.start(EXISTING_EMAIL);
    await flow.resend();
    expect(clerk.prepareFirstFactor).toHaveBeenLastCalledWith(EXISTING_EMAIL, {
      strategy: "email_code",
      emailAddressId: `idn_${EXISTING_EMAIL}`,
    });
    expect(clerk.sentCodes).toEqual([`signin:${EXISTING_EMAIL}`, `signin:${EXISTING_EMAIL}`]);
  });

  it("sends a new sign-up code", async () => {
    await flow.start(NEW_EMAIL);
    await flow.resend();
    expect(clerk.sentCodes).toEqual([`signup:${NEW_EMAIL}`, `signup:${NEW_EMAIL}`]);
  });

  it.each([
    ["too_many_requests", 429, "too_many_attempts", authFlowMessages.rateLimited],
    ["brand_new_code", 400, "unknown", authFlowMessages.resendFailed],
  ])("maps a failure (%s)", async (code, status, flowCode, message) => {
    await flow.start(NEW_EMAIL);
    clerk.prepareEmailAddressVerification.mockRejectedValueOnce(clerkApiError(code, status));
    expect(await rejection(flow.resend())).toMatchObject({ code: flowCode, message });
  });
});

describe("verify", () => {
  it("needs a started attempt, and Clerk", async () => {
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready", message: authFlowMessages.noAttempt });
    await flow.start(EXISTING_EMAIL);
    loaded = false;
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready", message: authFlowMessages.notReady });
  });

  it("signs in and activates the new session (AU-14)", async () => {
    await flow.start(EXISTING_EMAIL);
    await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });
    expect(clerk.attemptFirstFactor).toHaveBeenCalledWith(EXISTING_EMAIL, { strategy: "email_code", code: VALID_CODE });
    expect(clerk.setActive).toHaveBeenCalledWith({ session: NEW_SESSION_ID });
    // The attempt is finished.
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready" });
  });

  it("creates the account and activates the new session (AU-14)", async () => {
    await flow.start(NEW_EMAIL);
    await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });
    expect(clerk.setActive).toHaveBeenCalledWith({ session: NEW_SESSION_ID });
  });

  it("fills first name, last name and username when Clerk asks for them (AU-15)", async () => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(
      clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["first_name", "last_name", "username"] }),
    );

    await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });

    expect(clerk.update).toHaveBeenCalledTimes(1);
    const [email, fill] = clerk.update.mock.calls[0] ?? [];
    expect(email).toBe(NEW_EMAIL);
    expect(fill).toMatchObject({ firstName: "new.student+cs", lastName: "." });
    expect(fill?.username).toMatch(/^new_student_cs[a-z0-9]{4}$/);
    expect(clerk.setActive).toHaveBeenCalledWith({ session: NEW_SESSION_ID });
  });

  it("fills only what Clerk asks for", async () => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["username"] }));
    await flow.verify(VALID_CODE);
    expect(Object.keys(clerk.update.mock.calls[0]?.[1] ?? {})).toEqual(["username"]);
  });

  it.each([
    ["a phone number", ["first_name", "phone_number"] as const],
    ["a password", ["password"] as const],
    ["accepting legal terms", ["legal_accepted"] as const],
    ["nothing it names", [] as const],
  ])("stops with a message for the student when Clerk wants %s (AU-16, BUG-26)", async (_name, missingFields) => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: [...missingFields] }));

    const error = await rejection(flow.verify(VALID_CODE));

    expect(error).toMatchObject({
      code: "needs_unsupported_field",
      message: "We couldn’t finish creating your account. Please email meet@goodbyequest.com.",
    });
    expect(clerk.update).not.toHaveBeenCalled();
    expect(clerk.setActive).not.toHaveBeenCalled();
    // The attempt is over: verifying again does not reach Clerk (no half-created loop, B10).
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready" });
  });

  it("stops when Clerk refuses the filled values", async () => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["username"] }));
    clerk.update.mockRejectedValueOnce(clerkApiError("form_username_invalid_character"));
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "needs_unsupported_field" });
    expect(clerk.setActive).not.toHaveBeenCalled();
  });

  it("sends the student back to the email step, not to support, when the connection drops during the fill", async () => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["username"] }));
    clerk.update.mockRejectedValueOnce(new ClerkRuntimeError("Network error at https://clerk.example", { code: "network_error" }));

    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({
      code: "session_missing",
      message: "We lost the connection before your account was ready. Check your connection, then enter your email again.",
    });
    expect(clerk.setActive).not.toHaveBeenCalled();
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready" });

    // Starting again from the email step finishes the account.
    await expect(flow.start(NEW_EMAIL)).resolves.toEqual({ mode: "signup" });
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["username"] }));
    await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });
    expect(clerk.setActive).toHaveBeenCalledWith({ session: NEW_SESSION_ID });
  });

  it("stops when Clerk still is not satisfied after the fill", async () => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["first_name"] }));
    clerk.update.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["phone_number"] }));
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "needs_unsupported_field" });
    expect(clerk.setActive).not.toHaveBeenCalled();
  });

  it("keeps the student on the code step after a wrong code, and accepts the right one next (AU-18)", async () => {
    await flow.start(EXISTING_EMAIL);
    expect(await rejection(flow.verify("111111"))).toMatchObject({
      code: "invalid_code",
      message: "Invalid code. Please try again.",
    });
    await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });
  });

  it.each([
    ["verification_expired", "expired_code", authFlowMessages.expiredCode],
    ["verification_failed", "too_many_attempts", authFlowMessages.tooManyWrongCodes],
    ["user_locked", "too_many_attempts", authFlowMessages.locked],
    ["brand_new_code", "unknown", authFlowMessages.invalidCode],
  ])("maps %s (AU-18)", async (clerkCode, code, message) => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockRejectedValueOnce(clerkApiError(clerkCode));
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code, message });
  });

  describe("when Clerk says this browser is already signed in (AU-17)", () => {
    it.each(["verification_already_verified", "session_exists", "identifier_already_signed_in"])(
      "goes into the app on %s when a session exists",
      async (code) => {
        await flow.start(EXISTING_EMAIL);
        clerk.setSession("active");
        clerk.attemptFirstFactor.mockRejectedValueOnce(clerkApiError(code));

        await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "alreadySignedIn" });
        expect(clerk.setActive).not.toHaveBeenCalled();
      },
    );

    it("goes back to the email step when there is no session, so there is no /auth to /app loop (B10)", async () => {
      await flow.start(NEW_EMAIL);
      clerk.attemptEmailAddressVerification.mockRejectedValueOnce(clerkApiError("verification_already_verified"));

      expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({
        code: "session_missing",
        message: authFlowMessages.sessionMissing,
      });
      expect(clerk.setActive).not.toHaveBeenCalled();
      expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready" });
    });

    it("ends a pending session first", async () => {
      await flow.start(EXISTING_EMAIL);
      clerk.setSession("pending");
      clerk.attemptFirstFactor.mockRejectedValueOnce(clerkApiError("session_exists"));
      expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "session_missing" });
      expect(clerk.endSession).toHaveBeenCalledTimes(1);
    });

    it("still reports the right error when ending the pending session fails", async () => {
      await flow.start(EXISTING_EMAIL);
      clerk.setSession("pending");
      clerk.endSession.mockRejectedValueOnce(new Error("network down"));
      clerk.attemptFirstFactor.mockRejectedValueOnce(clerkApiError("session_exists"));
      expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "session_missing" });
    });
  });

  it.each(["needs_second_factor", "needs_new_password", "needs_client_trust", "needs_protect_check"] as const)(
    "stops when Clerk wants a sign-in step the app has no screen for (%s)",
    async (status) => {
      await flow.start(EXISTING_EMAIL);
      clerk.attemptFirstFactor.mockResolvedValueOnce(clerk.signInAttempt(EXISTING_EMAIL, { status }));
      expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({
        code: "needs_unsupported_field",
        message: "We couldn’t finish signing you in. Please email meet@goodbyequest.com.",
      });
      expect(clerk.setActive).not.toHaveBeenCalled();
    },
  );

  it("asks for a new code after an unexpected sign-in status, and keeps the attempt for it (7.3)", async () => {
    await flow.start(EXISTING_EMAIL);
    clerk.attemptFirstFactor.mockResolvedValueOnce(clerk.signInAttempt(EXISTING_EMAIL, { status: "needs_first_factor" }));

    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({
      code: "unknown",
      message: "That didn’t work. Please request a new code.",
    });
    await flow.resend();
    expect(clerk.sentCodes).toHaveLength(2);
  });

  it.each([
    ["an abandoned sign-up", { status: "abandoned" as const }],
    ["a finished sign-up without a session", { status: "complete" as const, createdSessionId: null }],
  ])("asks for a new code after %s (7.3)", async (_name, fields) => {
    await flow.start(NEW_EMAIL);
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(clerk.signUpAttempt(NEW_EMAIL, fields));
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ message: authFlowMessages.unexpectedStatus });
    expect(clerk.setActive).not.toHaveBeenCalled();
  });

  it("refuses a session Clerk leaves pending, and ends it, so the app never loops (BUG-22)", async () => {
    await flow.start(EXISTING_EMAIL);
    clerk.setActive.mockImplementationOnce(() => {
      clerk.setSession("pending");
      return Promise.resolve();
    });

    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({
      code: "needs_unsupported_field",
      message: authFlowMessages.cannotFinishSignIn,
    });
    expect(clerk.endSession).toHaveBeenCalledTimes(1);
    expect(clerk.session()).toBe("none");
  });

  it("trusts setActive when Clerk does not report the session at all", async () => {
    await flow.start(EXISTING_EMAIL);
    clerk.setActive.mockResolvedValueOnce(undefined);
    await expect(flow.verify(VALID_CODE)).resolves.toEqual({ status: "complete" });
    expect(clerk.endSession).not.toHaveBeenCalled();
  });

  it("sends the student back to the email step when the session cannot be activated", async () => {
    await flow.start(EXISTING_EMAIL);
    clerk.setActive.mockRejectedValueOnce(clerkApiError("brand_new_code"));
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "session_missing" });
    expect(await rejection(flow.verify(VALID_CODE))).toMatchObject({ code: "not_ready" });
  });
});

describe("console (AU-25)", () => {
  it("writes nothing to the console through a whole sign-up, failures included", async () => {
    await rejection(flow.verify(VALID_CODE));
    await flow.start(NEW_EMAIL);
    await rejection(flow.verify("000000"));
    clerk.attemptEmailAddressVerification.mockResolvedValueOnce(
      clerk.signUpAttempt(NEW_EMAIL, { missingFields: ["first_name", "last_name", "username"] }),
    );
    await flow.verify(VALID_CODE);

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("usernameFor", () => {
  it("keeps letters, digits, hyphens and underscores, and adds four random characters", () => {
    expect(usernameFor("X2Demo")).toMatch(/^x2demo[a-z0-9]{4}$/);
    expect(usernameFor("jane.doe+cs%1")).toMatch(/^jane_doe_cs_1[a-z0-9]{4}$/);
    expect(usernameFor("a-b_c")).toMatch(/^a-b_c[a-z0-9]{4}$/);
  });

  it("stays within Clerk’s 64-character limit", () => {
    const username = usernameFor("x".repeat(64));
    expect(username).toHaveLength(64);
    expect(username.startsWith("x".repeat(60))).toBe(true);
  });

  it("differs between calls", () => {
    const usernames = new Set(Array.from({ length: 20 }, () => usernameFor("x2demo")));
    expect(usernames.size).toBeGreaterThan(1);
  });
});
