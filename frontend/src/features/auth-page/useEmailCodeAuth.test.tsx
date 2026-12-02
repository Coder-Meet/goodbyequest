import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import { EmailCodeFlowProvider } from "@/auth/EmailCodeFlowContext";
import { AuthFlowError, type EmailCodeFlow } from "@/auth/flow";
import { notify } from "@/lib/notify";
import { deferred } from "./testing/renderSignInPage";
import {
  type CodeAttempt,
  initialSignInState,
  RESEND_COOLDOWN_MS,
  type SignInAction,
  type SignInState,
  signInReducer,
  useEmailCodeAuth,
} from "./useEmailCodeAuth";

function setup() {
  const start: Mock<EmailCodeFlow["start"]> = vi.fn(() => Promise.resolve({ mode: "signin" as const }));
  const resend: Mock<EmailCodeFlow["resend"]> = vi.fn(() => Promise.resolve());
  const verify: Mock<EmailCodeFlow["verify"]> = vi.fn(() => Promise.resolve({ status: "complete" as const }));
  const flow: EmailCodeFlow = { ready: true, start, resend, verify };
  const wrapper = ({ children }: { children: ReactNode }) => <EmailCodeFlowProvider value={flow}>{children}</EmailCodeFlowProvider>;
  const hook = renderHook(() => useEmailCodeAuth(), { wrapper });
  const auth = () => hook.result.current;
  return { auth, start, resend, verify };
}

/** Types the address and sends the code; the phase is `codeSent` afterwards. */
async function reachCodeStep(auth: () => ReturnType<typeof useEmailCodeAuth>, email = "x9demo@uwaterloo.ca") {
  act(() => auth().editEmail(email));
  await act(() => auth().submitEmail());
  expect(auth().state.phase.name).toBe("codeSent");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the email step", () => {
  it("sends the address trimmed and lower-cased, and records it on the attempt (AU-08)", async () => {
    const { auth, start } = setup();
    act(() => auth().editEmail("  X9Demo@UWaterloo.CA "));
    expect(await act(() => auth().submitEmail())).toBe("codeSent");
    expect(start).toHaveBeenCalledExactlyOnceWith("x9demo@uwaterloo.ca");
    expect(auth().state.phase).toMatchObject({ name: "codeSent", attempt: { address: "x9demo@uwaterloo.ca", mode: "signin", resent: false } });
    expect(auth().state.email).toBe("  X9Demo@UWaterloo.CA ");
  });

  it("asks the flow for nothing when the address is refused (AU-04)", async () => {
    const { auth, start } = setup();
    act(() => auth().editEmail("jordan@gmail.com"));
    expect(await act(() => auth().submitEmail())).toBe("invalid");
    expect(auth().state).toMatchObject({ emailProblem: "notUw", phase: { name: "idle" } });
    expect(start).not.toHaveBeenCalled();
  });

  it("ignores a submit with an empty or blank field (AU-11)", async () => {
    const { auth, start } = setup();
    act(() => auth().editEmail("   "));
    expect(await act(() => auth().submitEmail())).toBe("ignored");
    expect(auth().state.emailProblem).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it("checks a non-empty field when asked (on blur), leaves an empty one alone, and forgets the problem on the next edit (AU-05)", () => {
    const { auth } = setup();
    act(() => auth().checkEmail());
    expect(auth().state.emailProblem).toBeNull();
    act(() => auth().editEmail("x9demo"));
    act(() => auth().checkEmail());
    expect(auth().state.emailProblem).toBe("malformed");
    act(() => auth().editEmail("x9demo@"));
    expect(auth().state.emailProblem).toBeNull();
  });

  it("sends one code however often Continue is pressed while the first request runs", async () => {
    const { auth, start } = setup();
    const sent = deferred<{ mode: "signin" }>();
    start.mockReturnValueOnce(sent.promise);
    act(() => auth().editEmail("x9demo@uwaterloo.ca"));
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = auth().submitEmail();
    });
    expect(auth().state.phase.name).toBe("sending");
    expect(await act(() => auth().submitEmail())).toBe("ignored");
    await act(async () => {
      sent.resolve({ mode: "signin" });
      await first;
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(auth().state.phase.name).toBe("codeSent");
  });

  it("goes back to the email step with the flow’s sentence when no code could be sent, keeping the address (AU-24)", async () => {
    const { auth, start } = setup();
    start.mockRejectedValueOnce(new AuthFlowError("unknown", "We can’t send sign-in codes right now. Please try again later or email meet@goodbyequest.com."));
    act(() => auth().editEmail("x9demo@uwaterloo.ca"));
    expect(await act(() => auth().submitEmail())).toBe("failed");
    expect(auth().state).toMatchObject({
      email: "x9demo@uwaterloo.ca",
      phase: { name: "idle", problem: "We can’t send sign-in codes right now. Please try again later or email meet@goodbyequest.com." },
    });
  });

  it("never shows the text of something thrown that is not the flow’s own error (G-11)", async () => {
    const { auth, start } = setup();
    start.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    act(() => auth().editEmail("x9demo@uwaterloo.ca"));
    await act(() => auth().submitEmail());
    expect(auth().state.phase).toEqual({ name: "idle", problem: "We couldn’t send a code. Please try again." });
  });

  it("clears the failure once the address is edited", async () => {
    const { auth, start } = setup();
    start.mockRejectedValueOnce(new AuthFlowError("unknown", "We couldn’t reach the sign-in service."));
    act(() => auth().editEmail("x9demo@uwaterloo.ca"));
    await act(() => auth().submitEmail());
    act(() => auth().editEmail("x9demo2@uwaterloo.ca"));
    expect(auth().state.phase).toEqual({ name: "idle", problem: null });
  });
});

describe("the code step", () => {
  it("keeps digits only, at most six, and forgets a refusal as soon as the code changes (AU-12)", async () => {
    const { auth, verify } = setup();
    await reachCodeStep(auth);
    act(() => auth().editCode("12a 3-456789"));
    expect(auth().state.code).toBe("123456");
    verify.mockRejectedValueOnce(new AuthFlowError("invalid_code", "Invalid code. Please try again."));
    await act(() => auth().verify());
    expect(auth().state.phase).toMatchObject({ name: "codeSent", codeProblem: "Invalid code. Please try again." });
    act(() => auth().editCode("12345"));
    expect(auth().state.phase).toMatchObject({ name: "codeSent", codeProblem: null });
  });

  it("checks nothing until six digits are there (AU-11)", async () => {
    const { auth, verify } = setup();
    await reachCodeStep(auth);
    act(() => auth().editCode("12345"));
    expect(await act(() => auth().verify())).toBe("ignored");
    expect(verify).not.toHaveBeenCalled();
  });

  it("says welcome back after a sign-in, and that the account was created after a sign-up (AU-14)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const signIn = setup();
    await reachCodeStep(signIn.auth);
    act(() => signIn.auth().editCode("424242"));
    expect(await act(() => signIn.auth().verify())).toBe("done");
    expect(signIn.auth().state.phase.name).toBe("done");
    expect(success).toHaveBeenCalledExactlyOnceWith("Welcome back.");

    success.mockClear();
    const signUp = setup();
    signUp.start.mockResolvedValueOnce({ mode: "signup" });
    await reachCodeStep(signUp.auth, "new.student@uwaterloo.ca");
    act(() => signUp.auth().editCode("424242"));
    await act(() => signUp.auth().verify());
    expect(success).toHaveBeenCalledExactlyOnceWith("Account created. You’re signed in.");
  });

  it("gives no toast when the provider reports the browser signed in already (AU-14, AU-17)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const { auth, verify } = setup();
    verify.mockResolvedValueOnce({ status: "alreadySignedIn" });
    await reachCodeStep(auth);
    act(() => auth().editCode("424242"));
    expect(await act(() => auth().verify())).toBe("done");
    expect(success).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_code", "Invalid code. Please try again."],
    ["expired_code", "This code has expired. Please request a new one."],
    ["too_many_attempts", "Too many incorrect codes. Please request a new code and try again."],
    ["unknown", "That didn’t work. Please request a new code."],
    ["not_ready", "Enter your email address first."],
  ] as const)("stays on the code step with the flow’s sentence for %s (AU-18)", async (code, message) => {
    const { auth, verify } = setup();
    verify.mockRejectedValueOnce(new AuthFlowError(code, message));
    await reachCodeStep(auth);
    act(() => auth().editCode("000000"));
    expect(await act(() => auth().verify())).toBe("failed");
    expect(auth().state).toMatchObject({ code: "000000", phase: { name: "codeSent", codeProblem: message } });
  });

  it("falls back to 'Invalid code' for a failure that is not the flow’s own error (AU-18, G-11)", async () => {
    const { auth, verify } = setup();
    verify.mockRejectedValueOnce(new Error("Unexpected status: needs_second_factor"));
    await reachCodeStep(auth);
    act(() => auth().editCode("000000"));
    await act(() => auth().verify());
    expect(auth().state.phase).toMatchObject({ codeProblem: "Invalid code. Please try again." });
  });

  it("goes back to the email step, address kept, when the attempt has no session to finish with (AU-17, BUG-26)", async () => {
    const { auth, verify } = setup();
    verify.mockRejectedValueOnce(new AuthFlowError("session_missing", "Your sign-in didn’t finish. Please enter your email again."));
    await reachCodeStep(auth, "X9Demo@uwaterloo.ca");
    act(() => auth().editCode("424242"));
    expect(await act(() => auth().verify())).toBe("emailAgain");
    expect(auth().state).toEqual({
      email: "X9Demo@uwaterloo.ca",
      emailProblem: null,
      code: "",
      phase: { name: "idle", problem: "Your sign-in didn’t finish. Please enter your email again." },
    });
  });

  it("stops the attempt when the provider needs what the app cannot give (AU-16)", async () => {
    const { auth, verify } = setup();
    verify.mockRejectedValueOnce(
      new AuthFlowError("needs_unsupported_field", "We couldn’t finish creating your account. Please email meet@goodbyequest.com."),
    );
    await reachCodeStep(auth);
    act(() => auth().editCode("424242"));
    expect(await act(() => auth().verify())).toBe("stopped");
    expect(auth().state.phase).toMatchObject({
      name: "stopped",
      problem: "We couldn’t finish creating your account. Please email meet@goodbyequest.com.",
    });
    expect(await act(() => auth().verify())).toBe("ignored");
    act(() => auth().changeEmail());
    expect(auth().state.phase).toEqual({ name: "idle", problem: null });
  });

  it("returns to the email step with the typed address kept and the code and error cleared (AU-19)", async () => {
    const { auth, verify, start } = setup();
    verify.mockRejectedValueOnce(new AuthFlowError("invalid_code", "Invalid code. Please try again."));
    await reachCodeStep(auth, " X9Demo@uwaterloo.ca");
    act(() => auth().editCode("000000"));
    await act(() => auth().verify());
    act(() => auth().changeEmail());
    expect(auth().state).toEqual({ email: " X9Demo@uwaterloo.ca", emailProblem: null, code: "", phase: { name: "idle", problem: null } });
    await act(() => auth().submitEmail());
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("cannot leave the code step while the code is being checked", async () => {
    const { auth, verify } = setup();
    const checked = deferred<{ status: "complete" }>();
    verify.mockReturnValueOnce(checked.promise);
    await reachCodeStep(auth);
    act(() => auth().editCode("424242"));
    let verifying: Promise<unknown> = Promise.resolve();
    act(() => {
      verifying = auth().verify();
    });
    act(() => auth().changeEmail());
    expect(auth().state.phase.name).toBe("verifying");
    await act(async () => {
      checked.resolve({ status: "complete" });
      await verifying;
    });
    expect(auth().state.phase.name).toBe("done");
  });
});

describe("resending (AU-20)", () => {
  it("refuses for 30 seconds after the code was sent, then sends a new one and clears the code", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-11T20:24:00.000Z"), toFake: ["Date"] });
    const { auth, resend } = setup();
    await reachCodeStep(auth);
    act(() => auth().editCode("123"));

    vi.setSystemTime(Date.now() + RESEND_COOLDOWN_MS - 1);
    expect(await act(() => auth().resend())).toBe("ignored");
    expect(resend).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 1);
    expect(await act(() => auth().resend())).toBe("sent");
    expect(resend).toHaveBeenCalledTimes(1);
    expect(auth().state).toMatchObject({ code: "", phase: { name: "codeSent", attempt: { resent: true, sentAt: Date.now() } } });

    // The cooldown starts again from the new code.
    expect(await act(() => auth().resend())).toBe("ignored");
  });

  it("keeps the code step and says why when no new code could be sent (AU-24)", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-11T20:24:00.000Z"), toFake: ["Date"] });
    const { auth, resend } = setup();
    resend.mockRejectedValueOnce(new AuthFlowError("too_many_attempts", "Too many attempts. Please wait a few minutes and try again."));
    await reachCodeStep(auth);
    const sentAt = Date.now();
    vi.setSystemTime(sentAt + RESEND_COOLDOWN_MS);
    expect(await act(() => auth().resend())).toBe("failed");
    expect(auth().state.phase).toMatchObject({
      name: "codeSent",
      attempt: { sentAt, resent: false },
      resend: { name: "failed", problem: "Too many attempts. Please wait a few minutes and try again." },
    });
  });

  it("checks no code while a new one is being sent", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-11T20:24:00.000Z"), toFake: ["Date"] });
    const { auth, resend, verify } = setup();
    const resent = deferred<undefined>();
    resend.mockReturnValueOnce(resent.promise);
    await reachCodeStep(auth);
    act(() => auth().editCode("424242"));
    vi.setSystemTime(Date.now() + RESEND_COOLDOWN_MS);
    let resending: Promise<unknown> = Promise.resolve();
    act(() => {
      resending = auth().resend();
    });
    expect(await act(() => auth().verify())).toBe("ignored");
    expect(verify).not.toHaveBeenCalled();
    await act(async () => {
      resent.resolve(undefined);
      await resending;
    });
    expect(auth().state.phase).toMatchObject({ name: "codeSent", resend: { name: "ready" } });
  });

  it("cannot leave the code step while a new code is being sent", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-11T20:24:00.000Z"), toFake: ["Date"] });
    const { auth, resend, start } = setup();
    const resent = deferred<undefined>();
    resend.mockReturnValueOnce(resent.promise);
    await reachCodeStep(auth);
    vi.setSystemTime(Date.now() + RESEND_COOLDOWN_MS);
    let resending: Promise<unknown> = Promise.resolve();
    act(() => {
      resending = auth().resend();
    });
    act(() => auth().changeEmail());
    expect(auth().state.phase).toMatchObject({ name: "codeSent", resend: { name: "sending" } });
    await act(async () => {
      resent.resolve(undefined);
      await resending;
    });
    expect(auth().state.phase).toMatchObject({ name: "codeSent", attempt: { resent: true }, resend: { name: "ready" } });
    act(() => auth().changeEmail());
    expect(await act(() => auth().submitEmail())).toBe("codeSent");
    expect(start).toHaveBeenCalledTimes(2);
  });
});

describe("signInReducer", () => {
  const attempt: CodeAttempt = { address: "x9demo@uwaterloo.ca", mode: "signin", sentAt: 0, resent: false };
  const idle = initialSignInState;
  const sending: SignInState = { ...idle, email: "x9demo@uwaterloo.ca", phase: { name: "sending" } };
  const codeSent: SignInState = { ...sending, code: "424242", phase: { name: "codeSent", attempt, codeProblem: null, resend: { name: "ready" } } };
  const resending: SignInState = { ...codeSent, phase: { name: "codeSent", attempt, codeProblem: null, resend: { name: "sending" } } };
  const verifying: SignInState = { ...codeSent, phase: { name: "verifying", attempt } };
  const stopped: SignInState = { ...codeSent, code: "", phase: { name: "stopped", attempt, problem: "We couldn’t finish creating your account." } };

  it.each<[string, SignInState, SignInAction]>([
    ["a second send while one runs", sending, { type: "sendStarted" }],
    ["a code reported sent while not sending", idle, { type: "codeSent", attempt }],
    ["a second answer to the same send", codeSent, { type: "codeSent", attempt: { ...attempt, sentAt: 1 } }],
    ["a send failure after the code step opened", codeSent, { type: "sendFailed", problem: "x" }],
    ["an edit of the email field while a code is out", codeSent, { type: "emailEdited", value: "other@uwaterloo.ca" }],
    ["a blur check while sending", sending, { type: "emailChecked", problem: "malformed" }],
    ["checking a code while a new one is being sent", resending, { type: "verifyStarted" }],
    ["a code accepted that was never being checked", codeSent, { type: "verified" }],
    ["a refusal once the code was accepted", { ...verifying, phase: { name: "done", attempt } }, { type: "verifyFailed", problem: "x" }],
    ["a lost attempt reported on the code step", codeSent, { type: "attemptLost", problem: "x" }],
    ["a stop reported on the code step", codeSent, { type: "attemptStopped", problem: "x" }],
    ["a code edit while it is being checked", verifying, { type: "codeEdited", value: "1" }],
    ["a new code reported sent without a resend running", codeSent, { type: "resent", at: 1 }],
    ["a resend failure without a resend running", codeSent, { type: "resendFailed", problem: "x" }],
    ["a resend once the attempt has stopped", stopped, { type: "resendStarted" }],
    ["going back while the code is being checked", verifying, { type: "emailReopened" }],
    ["going back while a new code is being sent", resending, { type: "emailReopened" }],
  ])("ignores %s, so a late answer cannot pull the page back", (_case, state, action) => {
    expect(signInReducer(state, action)).toBe(state);
  });
});
