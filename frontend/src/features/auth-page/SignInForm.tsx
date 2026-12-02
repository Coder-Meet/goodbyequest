import { type FormEvent, useEffect, useRef, useState } from "react";
import { CodeStep } from "./CodeStep";
import { EmailStep } from "./EmailStep";
import { type ResendOutcome, type SubmitEmailOutcome, useEmailCodeAuth, type VerifyOutcome } from "./useEmailCodeAuth";

type FocusTarget = "email" | "code" | "changeEmail" | "resend";

/** Where the focus goes once a request ends, so it is never left on a control that went away or was disabled. */
const FOCUS_AFTER_SUBMIT: Record<SubmitEmailOutcome, FocusTarget | null> = { invalid: "email", codeSent: "code", failed: "email", ignored: null };
const FOCUS_AFTER_VERIFY: Record<VerifyOutcome, FocusTarget | null> = {
  failed: "code",
  emailAgain: "email",
  stopped: "changeEmail",
  done: null,
  ignored: null,
};
const FOCUS_AFTER_RESEND: Record<ResendOutcome, FocusTarget | null> = { sent: "code", failed: "resend", ignored: null };

/**
 * The sign-in sheet (the prototype's `.signsheet`): one form whose two numbered steps are the UW
 * email and the 6-digit code. Native validation is off, so our own messages show (AU-06).
 */
export function SignInForm() {
  const auth = useEmailCodeAuth();
  const { state } = auth;
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const changeEmailRef = useRef<HTMLButtonElement>(null);
  const resendRef = useRef<HTMLButtonElement>(null);
  // A new object for every request, so asking for the same target twice still moves the focus.
  const [focusRequest, setFocusRequest] = useState<{ target: FocusTarget } | null>(null);

  useEffect(() => {
    if (focusRequest === null) return;
    const refs = { email: emailRef, code: codeRef, changeEmail: changeEmailRef, resend: resendRef };
    const element = refs[focusRequest.target].current;
    element?.focus();
    // After a refused code, typing replaces it.
    if (focusRequest.target === "code" && element instanceof HTMLInputElement) element.select();
  }, [focusRequest]);

  const focus = (target: FocusTarget | null) => {
    if (target !== null) setFocusRequest({ target });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (state.phase.name === "idle") void auth.submitEmail().then((outcome) => focus(FOCUS_AFTER_SUBMIT[outcome]));
    else void auth.verify().then((outcome) => focus(FOCUS_AFTER_VERIFY[outcome]));
  };

  return (
    <form noValidate aria-label="Sign in" onSubmit={onSubmit} className="mt-2.5 border-t-2 border-foreground">
      <EmailStep
        state={state}
        emailRef={emailRef}
        changeEmailRef={changeEmailRef}
        onEmailEdit={auth.editEmail}
        onEmailBlur={auth.checkEmail}
        onChangeEmail={() => {
          auth.changeEmail();
          focus("email");
        }}
      />
      <CodeStep
        state={state}
        codeRef={codeRef}
        resendRef={resendRef}
        onCodeEdit={auth.editCode}
        onResend={() => void auth.resend().then((outcome) => focus(FOCUS_AFTER_RESEND[outcome]))}
      />
    </form>
  );
}
