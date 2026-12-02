import { type RefObject, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copy, emailProblemText } from "./copy";
import { FlowProblem } from "./FlowProblem";
import { StepRow } from "./StepRow";
import type { CodeAttempt, SignInState } from "./useEmailCodeAuth";

interface EmailFieldProps {
  state: SignInState;
  sending: boolean;
  /** Why the last attempt to send a code failed, if it did. */
  problem: string | null;
  inputRef: RefObject<HTMLInputElement>;
  onEdit: (value: string) => void;
  onBlur: () => void;
}

/** Under the field: our own check's error, else why the last send failed, else the hint. */
function EmailMessage({ id, fieldError, problem, empty }: { id: string; fieldError: string | null; problem: string | null; empty: boolean }) {
  if (fieldError !== null) {
    return (
      <p id={id} role="alert" className="text-dense text-destructive">
        {fieldError}
      </p>
    );
  }
  if (problem !== null) return <FlowProblem id={id} message={problem} after={copy.addressKept} />;
  return (
    <p id={id} className="text-dense text-muted-foreground">
      {empty ? copy.emailEmptyHint : copy.emailHint}
    </p>
  );
}

/** Step 1 while it is the current step: the field and Continue, with the message under them. */
function EmailField({ state, sending, problem, inputRef, onEdit, onBlur }: EmailFieldProps) {
  const id = useId();
  const messageId = `${id}-message`;
  const empty = state.email.trim() === "";
  const fieldError = state.emailProblem === null ? null : emailProblemText[state.emailProblem];

  return (
    <StepRow number={1} status="now">
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={id}>{copy.emailLabel}</Label>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <Input
            ref={inputRef}
            id={id}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={copy.emailPlaceholder}
            value={state.email}
            readOnly={sending}
            onChange={(event) => onEdit(event.target.value)}
            onBlur={onBlur}
            aria-invalid={fieldError === null ? undefined : true}
            aria-describedby={messageId}
            className="max-w-[400px] flex-[1_1_260px] max-tablet:max-w-none max-tablet:basis-full"
          />
          <Button type="submit" pending={sending} disabled={empty} aria-describedby={empty ? messageId : undefined} className="max-tablet:w-full">
            {sending ? copy.sendingCode : copy.continue}
          </Button>
        </div>
      </div>
      <EmailMessage id={messageId} fieldError={fieldError} problem={problem} empty={empty} />
    </StepRow>
  );
}

interface EmailSummaryProps {
  attempt: CodeAttempt;
  /** False while a request runs: the address cannot change under it. */
  canChange: boolean;
  buttonRef: RefObject<HTMLButtonElement>;
  onChange: () => void;
}

/** Step 1 once a code is out: the address it went to, and the way back (AU-19). */
function EmailSummary({ attempt, canChange, buttonRef, onChange }: EmailSummaryProps) {
  return (
    <StepRow number={1} status="done">
      <span className="text-dense font-medium text-muted-foreground">{copy.emailLabel}</span>
      <p className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <span className="min-w-0 font-mono text-[1rem] leading-6 tabular-nums [overflow-wrap:anywhere]">{attempt.address}</span>
        <Button ref={buttonRef} type="button" variant="link" disabled={!canChange} onClick={onChange}>
          {copy.changeEmail}
        </Button>
      </p>
    </StepRow>
  );
}

interface EmailStepProps {
  state: SignInState;
  emailRef: RefObject<HTMLInputElement>;
  changeEmailRef: RefObject<HTMLButtonElement>;
  onEmailEdit: (value: string) => void;
  onEmailBlur: () => void;
  onChangeEmail: () => void;
}

/** Step 1 of the sheet: the UW email. */
export function EmailStep({ state, emailRef, changeEmailRef, onEmailEdit, onEmailBlur, onChangeEmail }: EmailStepProps) {
  const { phase } = state;
  if (phase.name === "idle" || phase.name === "sending") {
    return (
      <EmailField
        state={state}
        sending={phase.name === "sending"}
        problem={phase.name === "idle" ? phase.problem : null}
        inputRef={emailRef}
        onEdit={onEmailEdit}
        onBlur={onEmailBlur}
      />
    );
  }
  const canChange = phase.name === "stopped" || (phase.name === "codeSent" && phase.resend.name !== "sending");
  return <EmailSummary attempt={phase.attempt} canChange={canChange} buttonRef={changeEmailRef} onChange={onChangeEmail} />;
}
