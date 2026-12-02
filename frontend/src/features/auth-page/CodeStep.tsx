import { type RefObject, useId } from "react";
import { DisabledReason } from "@/components/common/DisabledReason";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/format";
import { copy } from "./copy";
import { FlowProblem } from "./FlowProblem";
import { StepRow } from "./StepRow";
import { formatCountdown, useSecondsLeft } from "./useCountdown";
import { type CodeAttempt, RESEND_COOLDOWN_MS, type ResendState, type SignInState } from "./useEmailCodeAuth";
import { CODE_LENGTH } from "./validation";

/** The 6-digit code box (DESIGN-SPEC e, Input): Geist Mono 20px, 0.3em apart, 52px tall, at most 220px. */
const codeInputClassName = "h-[52px] max-w-[220px] font-mono text-[1.25rem] tracking-[0.3em] max-tablet:text-[1.25rem]";

/** Step 2 before the email checks out: the box is there, but closed. */
function CodeLater() {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <StepRow number={2} status="later">
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={id} className="text-muted-foreground">
          {copy.codeLabel}
        </Label>
        <Input id={id} disabled placeholder={copy.codePlaceholder} aria-describedby={hintId} className={codeInputClassName} />
      </div>
      <p id={hintId} className="text-dense text-subtle">
        {copy.codeComesLater}
      </p>
    </StepRow>
  );
}

/** Says where the code went, and when, once it is a resent one (AU-08, AU-20, AU-24). */
function SentLine({ id, attempt }: { id: string; attempt: CodeAttempt }) {
  const address = <strong className="font-semibold [overflow-wrap:anywhere]">{attempt.address}</strong>;
  return (
    <p id={id}>
      {attempt.resent ? (
        <>
          We sent a new code to {address} at <span className="font-mono">{formatClock(new Date(attempt.sentAt))}</span>.
        </>
      ) : (
        <>We sent a 6-digit code to {address}.</>
      )}
    </p>
  );
}

interface ResendLineProps {
  attempt: CodeAttempt;
  resend: ResendState;
  /** True while the code is being checked: one request at a time. */
  blocked: boolean;
  buttonRef: RefObject<HTMLButtonElement>;
  onResend: () => void;
}

/** "Resend code", closed for 30 seconds after each code with the time left beside it (AU-20). Keyed by `sentAt`. */
function ResendLine({ attempt, resend, blocked, buttonRef, onResend }: ResendLineProps) {
  const countdownId = useId();
  const secondsLeft = useSecondsLeft(attempt.sentAt + RESEND_COOLDOWN_MS);
  const sending = resend.name === "sending";
  const coolingDown = secondsLeft > 0;
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <Button
          ref={buttonRef}
          type="button"
          variant="link"
          pending={sending}
          disabled={blocked || coolingDown}
          aria-describedby={coolingDown ? countdownId : undefined}
          onClick={onResend}
        >
          {sending ? copy.resending : copy.resend}
        </Button>
        {coolingDown && (
          <span id={countdownId} className="text-small text-subtle">
            in <span className="font-mono tabular-nums">{formatCountdown(secondsLeft)}</span>
          </span>
        )}
      </p>
      {resend.name === "failed" && (
        <p role="alert" className="text-dense text-destructive">
          {resend.problem}
        </p>
      )}
    </>
  );
}

interface VerifyButtonProps {
  label: string;
  /** Checking the code now. */
  checking: boolean;
  complete: boolean;
  /** Another request (a resend) is running. */
  blocked: boolean;
}

/** The submit button, with "Enter all 6 digits" printed beside it until the code is complete (AU-11). */
function VerifyButton({ label, checking, complete, blocked }: VerifyButtonProps) {
  if (checking) {
    return (
      <Button type="submit" pending className="max-tablet:w-full">
        {copy.checkingCode}
      </Button>
    );
  }
  if (!complete) {
    return (
      <DisabledReason reason={copy.enterAllDigits} className="max-tablet:flex-[1_1_100%]">
        <Button type="submit" disabled className="max-tablet:flex-1">
          {label}
        </Button>
      </DisabledReason>
    );
  }
  return (
    <Button type="submit" disabled={blocked} className="max-tablet:w-full">
      {label}
    </Button>
  );
}

interface CodeStepProps {
  state: SignInState;
  codeRef: RefObject<HTMLInputElement>;
  resendRef: RefObject<HTMLButtonElement>;
  onCodeEdit: (value: string) => void;
  onResend: () => void;
}

/** Step 2 of the sheet: the emailed code. */
export function CodeStep({ state, codeRef, resendRef, onCodeEdit, onResend }: CodeStepProps) {
  const id = useId();
  const { phase } = state;
  if (phase.name === "idle" || phase.name === "sending") return <CodeLater />;
  if (phase.name === "stopped") {
    return (
      <StepRow number={2} status="now">
        <FlowProblem id={`${id}-problem`} message={phase.problem} />
      </StepRow>
    );
  }

  const { attempt } = phase;
  const checking = phase.name !== "codeSent";
  const codeProblem = phase.name === "codeSent" ? phase.codeProblem : null;
  const resend: ResendState = phase.name === "codeSent" ? phase.resend : { name: "ready" };
  const sentId = `${id}-sent`;
  const problemId = `${id}-problem`;

  return (
    <StepRow number={2} status="now">
      <SentLine id={sentId} attempt={attempt} />
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={id}>{copy.codeLabel}</Label>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <Input
            ref={codeRef}
            id={id}
            name="code"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            placeholder={copy.codePlaceholder}
            value={state.code}
            readOnly={checking}
            onChange={(event) => onCodeEdit(event.target.value)}
            aria-invalid={codeProblem === null ? undefined : true}
            aria-describedby={codeProblem === null ? sentId : `${sentId} ${problemId}`}
            className={cn(codeInputClassName, "w-[220px] flex-none max-tablet:w-full max-tablet:max-w-none max-tablet:flex-[1_1_100%]")}
          />
          <VerifyButton
            label={attempt.mode === "signup" ? copy.verifySignUp : copy.verifySignIn}
            checking={checking}
            complete={state.code.length === CODE_LENGTH}
            blocked={resend.name === "sending"}
          />
        </div>
      </div>
      {codeProblem !== null && (
        <p id={problemId} role="alert" className="text-dense text-destructive">
          {codeProblem}
        </p>
      )}
      {attempt.mode === "signup" && <p className="text-dense text-muted-foreground">{copy.newAccount}</p>}
      <ResendLine key={attempt.sentAt} attempt={attempt} resend={resend} blocked={checking} buttonRef={resendRef} onResend={onResend} />
      <p className="text-dense text-muted-foreground">{copy.spamFolder}</p>
    </StepRow>
  );
}
