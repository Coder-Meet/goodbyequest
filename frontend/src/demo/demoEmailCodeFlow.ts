import { AuthFlowError, type EmailCodeFlow } from "@/auth/flow";
import { demoSession, demoUserFor, sessionStatus, signInDemoUser } from "./demoSession";

/** Codes the fake accepts or rejects in a known way, so every branch of the sign-in page can be reached. */
export const DEMO_CODES = {
  valid: "424242",
  invalid: "000000",
  expired: "999999",
} as const;

const UW_EMAIL = /^[^@\s]+@uwaterloo\.ca$/i;
/** An address that starts with "new" plays a first-time student. */
const SIGN_UP_PREFIX = "new";

/**
 * The email-code flow without Clerk or email. Any @uwaterloo.ca address gets a "code"; `DEMO_CODES`
 * says what each code does, and any other code counts as mistyped. A valid code signs in the
 * address's account (`demoUserFor`): the demo student's own, or a new student's. Not ready while the
 * demo session is loading, like Clerk before it has loaded.
 */
export function createDemoEmailCodeFlow(): EmailCodeFlow {
  let sentTo: string | null = null;
  const codeSent = () => sentTo !== null;
  const isReady = () => sessionStatus(demoSession.getState()) !== "loading";
  const notReady = () => new AuthFlowError("not_ready", "Still loading, please try again in a moment.");
  const requireCodeSent = () =>
    codeSent() ? Promise.resolve() : Promise.reject(new AuthFlowError("not_ready", "Enter your email first."));

  return {
    get ready() {
      return isReady();
    },
    start(email) {
      if (!isReady()) return Promise.reject(notReady());
      const address = email.trim().toLowerCase();
      if (!UW_EMAIL.test(address)) {
        return Promise.reject(new AuthFlowError("unknown", "The demo only accepts @uwaterloo.ca addresses."));
      }
      sentTo = address;
      return Promise.resolve({ mode: address.startsWith(SIGN_UP_PREFIX) ? "signup" : "signin" });
    },
    resend: requireCodeSent,
    async verify(code) {
      await requireCodeSent();
      if (code === DEMO_CODES.expired) throw new AuthFlowError("expired_code", "That code has expired. Request a new one.");
      if (code !== DEMO_CODES.valid) throw new AuthFlowError("invalid_code", "That code is not correct.");
      if (sessionStatus(demoSession.getState()) === "signedIn") return { status: "alreadySignedIn" };
      signInDemoUser(demoUserFor(sentTo ?? ""));
      return { status: "complete" };
    },
  };
}
