import { limits } from "@/content/limits";
import type { EmailProblem } from "./validation";

/**
 * Every sentence the sign-in page writes itself (DESIGN-SPEC i, Sign-in). Failures of the sign-in
 * service come from the flow, already written for students (`AuthFlowError.message`).
 */
export const copy = {
  heading: "Sign in with your UW email.",
  lede: "We email you a 6-digit code. No passwords. If you’re new, the same code creates your account.",
  facts: [
    "Free, no ads, no paid tier",
    `${limits.watchlistPerTerm} watchlist sections per term`,
    `a $${limits.aiSpendUsd.toFixed(2)} AI budget per account`,
    "not affiliated with the University of Waterloo; you still enrol on Quest.",
  ].join(" · "),
  backToHome: "Back to home",

  emailLabel: "UW email",
  emailPlaceholder: "you@uwaterloo.ca",
  emailHint: "We’ll email a code to this address.",
  emailEmptyHint: "Enter your @uwaterloo.ca address to continue.",
  continue: "Continue",
  sendingCode: "Sending code…",
  addressKept: "Your address is still here when you press Continue.",
  changeEmail: "Use a different email",

  codeLabel: "6-digit code",
  codePlaceholder: "000000",
  codeComesLater: "We send it once your email checks out.",
  verifySignIn: "Verify & sign in",
  verifySignUp: "Verify & create account",
  checkingCode: "Checking code…",
  enterAllDigits: "Enter all 6 digits",
  newAccount: "There’s no account for this address yet, so this code creates one.",
  resend: "Resend code",
  resending: "Sending a new code…",
  spamFolder: "Waiting for a code? Please check your spam or junk folder.",

  /** Toasts once the code is accepted (AU-14), in the design's voice: no exclamation marks. */
  signedIn: "Welcome back.",
  signedUp: "Account created. You’re signed in.",

  /** Used only when a call fails with something that is not an `AuthFlowError`. */
  sendFailed: "We couldn’t send a code. Please try again.",
  verifyFailed: "Invalid code. Please try again.",
  resendFailed: "We couldn’t send a new code. Please try again.",
} as const;

export const emailProblemText: Readonly<Record<EmailProblem, string>> = {
  malformed: "Please enter a valid email address.",
  notUw: "Only @uwaterloo.ca email addresses are allowed.",
};
