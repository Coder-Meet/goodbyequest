import { type ReactNode, useId } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/cn";

/** What a field's control needs to be tied to its label, hint and error. */
export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
}

export interface FieldProps {
  label: string;
  /** A 13px sentence under the control ("We'll email a code to this address."). */
  hint?: string;
  /** Replaces the hint while set: a sentence in red, announced, with the control marked invalid. */
  error?: string;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * A labelled control (DESIGN-SPEC e, Input): the label above (13/500), the control, then the hint or
 * the error. The error is `role="alert"` and the control gets `aria-invalid` and points at it.
 */
export function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId();
  const messageId = `${id}-message`;
  const message = error ?? hint;
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        "aria-describedby": message === undefined ? undefined : messageId,
        "aria-invalid": error === undefined ? undefined : true,
      })}
      {message !== undefined && (
        <p
          id={messageId}
          role={error === undefined ? undefined : "alert"}
          className={cn("text-dense", error === undefined ? "text-muted-foreground" : "text-destructive")}
        >
          {message}
        </p>
      )}
    </div>
  );
}
