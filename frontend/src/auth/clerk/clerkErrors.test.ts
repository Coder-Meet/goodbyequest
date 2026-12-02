import { ClerkAPIResponseError, ClerkOfflineError, ClerkRuntimeError } from "@clerk/react/errors";
import { describe, expect, it } from "vitest";
import { AuthFlowError } from "../flow";
import { authFlowMessages, clerkErrorCode, type FlowStep, isAlreadySignedInError, toAuthFlowError } from "./clerkErrors";
import { clerkApiError } from "./testing/fakeClerk";

const steps: FlowStep[] = ["start", "resend", "verify"];

describe("toAuthFlowError", () => {
  it.each([
    ["form_code_incorrect", "invalid_code", authFlowMessages.invalidCode],
    ["verification_expired", "expired_code", authFlowMessages.expiredCode],
    ["verification_failed", "too_many_attempts", authFlowMessages.tooManyWrongCodes],
    ["too_many_requests", "too_many_attempts", authFlowMessages.rateLimited],
    ["user_locked", "too_many_attempts", authFlowMessages.locked],
    ["not_allowed_access", "unknown", authFlowMessages.notAllowed],
    ["strategy_for_user_invalid", "unknown", authFlowMessages.codesUnavailable],
    ["captcha_invalid", "unknown", authFlowMessages.captcha],
    ["captcha_missing_token", "unknown", authFlowMessages.captcha],
  ])("maps Clerk’s %s to %s on every step", (clerkCode, code, message) => {
    for (const step of steps) {
      expect(toAuthFlowError(clerkApiError(clerkCode), step)).toMatchObject({ code, message });
    }
  });

  it("reads a malformed parameter as a bad address before the code step and a bad code on it", () => {
    expect(toAuthFlowError(clerkApiError("form_param_format_invalid"), "start")).toMatchObject({
      code: "unknown",
      message: authFlowMessages.invalidEmail,
    });
    expect(toAuthFlowError(clerkApiError("form_param_format_invalid"), "verify")).toMatchObject({
      code: "invalid_code",
      message: authFlowMessages.invalidCode,
    });
  });

  it("treats any 429 as too many attempts", () => {
    expect(toAuthFlowError(clerkApiError("some_new_limit", 429), "start")).toMatchObject({
      code: "too_many_attempts",
      message: authFlowMessages.rateLimited,
    });
  });

  it.each([
    ["Clerk’s network error", new ClerkRuntimeError("Network error at https://clerk.example", { code: "network_error" })],
    ["Clerk’s offline error", new ClerkOfflineError("Browser is offline")],
  ])("explains %s as a connection problem", (_name, error) => {
    expect(toAuthFlowError(error, "verify")).toMatchObject({ code: "unknown", message: authFlowMessages.network });
  });

  it.each([
    ["start", authFlowMessages.sendFailed],
    ["resend", authFlowMessages.resendFailed],
    ["verify", authFlowMessages.invalidCode],
  ] as const)("falls back to our own sentence for anything else on %s (AU-18)", (step, message) => {
    const unknownClerk = toAuthFlowError(clerkApiError("brand_new_code"), step);
    expect(unknownClerk).toMatchObject({ code: "unknown", message });
    expect(toAuthFlowError(new ClerkAPIResponseError("empty", { data: [], status: 400 }), step)).toMatchObject({ message });
    expect(toAuthFlowError(new ClerkRuntimeError("Something else", { code: "other" }), step)).toMatchObject({ message });
    expect(toAuthFlowError(new TypeError("Failed to fetch"), step)).toMatchObject({ message });
    expect(toAuthFlowError("a string", step)).toMatchObject({ message });
    expect(toAuthFlowError(undefined, step)).toMatchObject({ message });
  });

  it("never passes Clerk’s own text through (BUG-18)", () => {
    const codes = ["form_code_incorrect", "brand_new_code", "user_locked", "form_param_format_invalid", "captcha_invalid"];
    for (const code of codes) {
      for (const step of steps) {
        const { message } = toAuthFlowError(clerkApiError(code), step);
        expect(Object.values(authFlowMessages)).toContain(message);
        expect(message).not.toMatch(/clerk|dashboard/i);
      }
    }
  });

  it("returns an AuthFlowError unchanged", () => {
    const own = new AuthFlowError("needs_unsupported_field", authFlowMessages.cannotFinishSignUp);
    expect(toAuthFlowError(own, "verify")).toBe(own);
  });
});

describe("clerkErrorCode and isAlreadySignedInError", () => {
  it("reads the first Clerk error code, and nothing from other errors", () => {
    expect(clerkErrorCode(clerkApiError("form_identifier_not_found"))).toBe("form_identifier_not_found");
    expect(clerkErrorCode(new ClerkAPIResponseError("empty", { data: [], status: 400 }))).toBeNull();
    expect(clerkErrorCode(new Error("form_identifier_not_found"))).toBeNull();
    expect(clerkErrorCode(null)).toBeNull();
  });

  it.each(["session_exists", "identifier_already_signed_in", "verification_already_verified"])(
    "recognises %s as already signed in (AU-17)",
    (code) => {
      expect(isAlreadySignedInError(clerkApiError(code))).toBe(true);
    },
  );

  it("does not mistake other errors for it", () => {
    expect(isAlreadySignedInError(clerkApiError("form_code_incorrect"))).toBe(false);
    expect(isAlreadySignedInError(new Error("session_exists"))).toBe(false);
  });
});
