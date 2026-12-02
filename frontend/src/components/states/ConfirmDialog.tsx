import { type MouseEvent, type ReactNode, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Stepper } from "./Stepper";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A question that names the thing: "Delete Plan A?", "Stop watching BET 210 LEC 081?" */
  title: string;
  /** What happens, what is not touched, and whether it can be undone. */
  children: ReactNode;
  /** Names the action: "Delete Plan A", "Stop watching". */
  confirmLabel: string;
  /** Shown while the action runs: "Deleting Plan A…". */
  pendingLabel?: string;
  /** The way out that changes nothing: "Keep Plan A", "Keep watching". */
  cancelLabel?: string;
  /** A removal is destructive (the default); a harmless confirmation is primary. */
  destructive?: boolean;
  /**
   * Runs the action. The dialog stays open, with the action pending, until it settles; it closes
   * when it succeeds and stays open when it fails (the caller says why, with `notify.error`).
   */
  onConfirm: () => void | Promise<void>;
}

/**
 * Asks before something that cannot be taken back (map D7; BUG-16): delete a schedule or a chat,
 * remove a whole course, stop watching a section with an alert on. Focus starts on the way out.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  children,
  confirmLabel,
  pendingLabel,
  cancelLabel = "Cancel",
  destructive = true,
  onConfirm,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);

  const confirm = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setPending(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      // The caller reports the failure; the dialog stays so the person can try again or back out.
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="grid grid-cols-1 gap-2">{children}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            disabled={pending}
            aria-busy={pending || undefined}
            onClick={(event) => void confirm(event)}
          >
            {pending && <Stepper />}
            {pending ? (pendingLabel ?? confirmLabel) : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
