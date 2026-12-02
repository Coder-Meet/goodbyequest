import { useReducer, useRef } from "react";
import { useEmailCodeFlow } from "@/auth/EmailCodeFlowContext";
import { AuthFlowError } from "@/auth/flow";
import { notify } from "@/lib/notify";
import { copy } from "./copy";
import { CODE_LENGTH, codeDigits, type EmailProblem, emailProblem, normaliseEmail } from "./validation";

/** How long after a code was sent before another can be asked for (AU-20). */
export const RESEND_COOLDOWN_MS = 30_000;

type SignInMode = "signin" | "signup";

/** One emailed code: where it went, what it does, and when it was sent. */
export interface CodeAttempt {
  /** Trimmed and lower-cased, as it was sent (AU-08). */
  readonly address: string;
  /** Whether the code signs in to an account or creates one (AU-10). */
  readonly mode: SignInMode;
  /** When the latest code was sent, in ms since the epoch. The resend cooldown runs from here. */
  readonly sentAt: number;
  /** True once a second code has been sent, so the page can say when the new one went out. */
  readonly resent: boolean;
}

export type ResendState = { readonly name: "ready" } | { readonly name: "sending" } | { readonly name: "failed"; readonly problem: string };

/**
 * Where the sign-in stands. The five states of FRONTEND-MAP 6.4 (idle, sending, code sent,
 * verifying, done), plus `stopped`: the provider needs something the app cannot give (AU-16), so
 * this attempt is over and only "Use a different email" is left.
 */
type SignInPhase =
  /** The email step. `problem` is why the last attempt to send a code failed, if it did. */
  | { readonly name: "idle"; readonly problem: string | null }
  | { readonly name: "sending" }
  /** The code step. `codeProblem` is why the last code was refused, if it was. */
  | { readonly name: "codeSent"; readonly attempt: CodeAttempt; readonly codeProblem: string | null; readonly resend: ResendState }
  | { readonly name: "verifying"; readonly attempt: CodeAttempt }
  | { readonly name: "stopped"; readonly attempt: CodeAttempt; readonly problem: string }
  /** The code was accepted. The page leaves for the app as soon as the session reports it. */
  | { readonly name: "done"; readonly attempt: CodeAttempt };

export interface SignInState {
  /** The email field as typed. Kept when the student goes back to change it (AU-19). */
  readonly email: string;
  /** Our own check of the email field, shown under it (AU-04, AU-05). */
  readonly emailProblem: EmailProblem | null;
  /** The code field: digits only, at most six. */
  readonly code: string;
  readonly phase: SignInPhase;
}

export type SignInAction =
  | { type: "emailEdited"; value: string }
  | { type: "emailChecked"; problem: EmailProblem | null }
  | { type: "sendStarted" }
  | { type: "sendFailed"; problem: string }
  | { type: "codeSent"; attempt: CodeAttempt }
  | { type: "codeEdited"; value: string }
  | { type: "verifyStarted" }
  | { type: "verifyFailed"; problem: string }
  | { type: "verified" }
  | { type: "attemptStopped"; problem: string }
  | { type: "attemptLost"; problem: string }
  | { type: "resendStarted" }
  | { type: "resent"; at: number }
  | { type: "resendFailed"; problem: string }
  | { type: "emailReopened" };

const RESEND_READY: ResendState = { name: "ready" };

export const initialSignInState: SignInState = { email: "", emailProblem: null, code: "", phase: { name: "idle", problem: null } };

/**
 * Every transition. An action that does not fit the current phase is ignored, so a late answer to
 * a request the student has moved on from cannot pull the page back.
 */
export function signInReducer(state: SignInState, action: SignInAction): SignInState {
  const { phase } = state;
  switch (action.type) {
    case "emailEdited":
      return phase.name === "idle" ? { ...state, email: action.value, emailProblem: null, phase: { name: "idle", problem: null } } : state;
    case "emailChecked":
      return phase.name === "idle" ? { ...state, emailProblem: action.problem } : state;
    case "sendStarted":
      return phase.name === "idle" ? { ...state, emailProblem: null, phase: { name: "sending" } } : state;
    case "sendFailed":
      return phase.name === "sending" ? { ...state, phase: { name: "idle", problem: action.problem } } : state;
    case "codeSent":
      return phase.name === "sending"
        ? { ...state, code: "", phase: { name: "codeSent", attempt: action.attempt, codeProblem: null, resend: RESEND_READY } }
        : state;
    case "codeEdited":
      return phase.name === "codeSent" ? { ...state, code: codeDigits(action.value), phase: { ...phase, codeProblem: null } } : state;
    case "verifyStarted":
      return phase.name === "codeSent" && phase.resend.name !== "sending" ? { ...state, phase: { name: "verifying", attempt: phase.attempt } } : state;
    case "verifyFailed":
      return phase.name === "verifying"
        ? { ...state, phase: { name: "codeSent", attempt: phase.attempt, codeProblem: action.problem, resend: RESEND_READY } }
        : state;
    case "verified":
      return phase.name === "verifying" ? { ...state, phase: { name: "done", attempt: phase.attempt } } : state;
    case "attemptStopped":
      return phase.name === "verifying" ? { ...state, code: "", phase: { name: "stopped", attempt: phase.attempt, problem: action.problem } } : state;
    case "attemptLost":
      return phase.name === "verifying" ? { ...state, code: "", phase: { name: "idle", problem: action.problem } } : state;
    case "resendStarted":
      return phase.name === "codeSent" ? { ...state, phase: { ...phase, resend: { name: "sending" } } } : state;
    case "resent":
      return phase.name === "codeSent" && phase.resend.name === "sending"
        ? {
            ...state,
            code: "",
            phase: { name: "codeSent", attempt: { ...phase.attempt, sentAt: action.at, resent: true }, codeProblem: null, resend: RESEND_READY },
          }
        : state;
    case "resendFailed":
      return phase.name === "codeSent" && phase.resend.name === "sending"
        ? { ...state, phase: { ...phase, resend: { name: "failed", problem: action.problem } } }
        : state;
    case "emailReopened":
      return (phase.name === "codeSent" && phase.resend.name !== "sending") || phase.name === "stopped"
        ? { ...state, code: "", phase: { name: "idle", problem: null } }
        : state;
  }
}

/** The flow's own sentence when it gave one; ours otherwise. Nothing else thrown is ever shown (G-11). */
function sentenceFor(error: unknown, fallback: string): string {
  return error instanceof AuthFlowError ? error.message : fallback;
}

/** What a request ended in, so the form knows where to put the focus. "ignored": it did not run. */
export type SubmitEmailOutcome = "invalid" | "codeSent" | "failed" | "ignored";
export type VerifyOutcome = "done" | "failed" | "emailAgain" | "stopped" | "ignored";
export type ResendOutcome = "sent" | "failed" | "ignored";

interface EmailCodeAuth {
  readonly state: SignInState;
  editEmail: (value: string) => void;
  /** Checks a non-empty email field, as when it loses focus (AU-05). */
  checkEmail: () => void;
  /** Checks the address, then asks the flow to send a code to it. */
  submitEmail: () => Promise<SubmitEmailOutcome>;
  editCode: (value: string) => void;
  verify: () => Promise<VerifyOutcome>;
  resend: () => Promise<ResendOutcome>;
  /** Back to the email step with the typed address kept and the code cleared (AU-19). */
  changeEmail: () => void;
}

/**
 * The sign-in page's state machine over the `EmailCodeFlow` the auth provider publishes (Clerk, or
 * the demo fake). One request runs at a time. It never navigates: the page goes into the app when
 * the session says it is signed in, so it cannot get there without a session (AU-17, BUG-26).
 */
export function useEmailCodeAuth(): EmailCodeAuth {
  const flow = useEmailCodeFlow();
  const [state, dispatch] = useReducer(signInReducer, initialSignInState);
  const running = useRef(false);

  /** Runs one request, unless one is running already. */
  async function exclusive<T>(request: () => Promise<T>): Promise<T | "ignored"> {
    if (running.current) return "ignored";
    running.current = true;
    try {
      return await request();
    } finally {
      running.current = false;
    }
  }

  const { phase } = state;

  return {
    state,
    editEmail: (value) => dispatch({ type: "emailEdited", value }),
    checkEmail: () => {
      if (state.email.trim() !== "") dispatch({ type: "emailChecked", problem: emailProblem(state.email) });
    },
    submitEmail: () =>
      exclusive(async () => {
        if (phase.name !== "idle" || state.email.trim() === "") return "ignored";
        const problem = emailProblem(state.email);
        if (problem !== null) {
          dispatch({ type: "emailChecked", problem });
          return "invalid";
        }
        const address = normaliseEmail(state.email);
        dispatch({ type: "sendStarted" });
        try {
          const { mode } = await flow.start(address);
          dispatch({ type: "codeSent", attempt: { address, mode, sentAt: Date.now(), resent: false } });
          return "codeSent";
        } catch (error) {
          dispatch({ type: "sendFailed", problem: sentenceFor(error, copy.sendFailed) });
          return "failed";
        }
      }),
    editCode: (value) => dispatch({ type: "codeEdited", value }),
    verify: () =>
      exclusive(async () => {
        if (phase.name !== "codeSent" || state.code.length !== CODE_LENGTH) return "ignored";
        dispatch({ type: "verifyStarted" });
        try {
          const result = await flow.verify(state.code);
          dispatch({ type: "verified" });
          // "alreadySignedIn" is not news to the student, so it gets no toast (AU-14).
          if (result.status === "complete") notify.success(phase.attempt.mode === "signup" ? copy.signedUp : copy.signedIn);
          return "done";
        } catch (error) {
          if (error instanceof AuthFlowError && error.code === "session_missing") {
            dispatch({ type: "attemptLost", problem: error.message });
            return "emailAgain";
          }
          if (error instanceof AuthFlowError && error.code === "needs_unsupported_field") {
            dispatch({ type: "attemptStopped", problem: error.message });
            return "stopped";
          }
          dispatch({ type: "verifyFailed", problem: sentenceFor(error, copy.verifyFailed) });
          return "failed";
        }
      }),
    resend: () =>
      exclusive(async () => {
        if (phase.name !== "codeSent" || Date.now() < phase.attempt.sentAt + RESEND_COOLDOWN_MS) return "ignored";
        dispatch({ type: "resendStarted" });
        try {
          await flow.resend();
          dispatch({ type: "resent", at: Date.now() });
          return "sent";
        } catch (error) {
          dispatch({ type: "resendFailed", problem: sentenceFor(error, copy.resendFailed) });
          return "failed";
        }
      }),
    // The reducer refuses this while a send, a check or a resend runs, so no request is left behind.
    changeEmail: () => dispatch({ type: "emailReopened" }),
  };
}
