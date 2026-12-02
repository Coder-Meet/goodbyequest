import { type MouseEvent, useRef, useState } from "react";
import { RemoveIcon } from "@/components/common/icons";
import { Stepper } from "@/components/states/Stepper";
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
import type { WatchlistItem } from "@/domain/watchlist";
import { sectionName } from "@/features/course-kit";
import { CodeText } from "@/lib/codeText";
import { SLOTS } from "./copy";
import { emailedWhen } from "./lib/alertControl";

/** What removing does to the row's alert, in the dialog's first sentence (DESIGN-SPEC i, Watchlist). */
function consequence(item: WatchlistItem, asOf: Date): string {
  switch (item.alert) {
    case "armed":
      return "Its alert is on. Removing the section turns the alert off too, so no email will come for it.";
    case "sent": {
      if (item.lastNotifiedAt === null) return "Its one alert email has gone out. Nothing else is waiting on it.";
      const when = emailedWhen(item.lastNotifiedAt, asOf);
      return `Its one alert email went out ${when.preposition} ${when.text}. Nothing else is waiting on it.`;
    }
    case "off":
      return "It has no alert on.";
  }
}

interface StopWatchingDialogProps {
  /** The row being asked about. Kept while the dialog closes, so its words stay put. */
  item: WatchlistItem | null;
  open: boolean;
  /** Sections watched in the term now, so the dialog can say what is left. */
  used: number;
  asOf: Date;
  onOpenChange: (open: boolean) => void;
  /**
   * Removes the row. Resolves false when the row had another change on its way and nothing was sent,
   * and rejects when it fails (the failure has its own toast); either way the dialog stays.
   */
  onConfirm: (item: WatchlistItem) => Promise<boolean>;
  /** Where focus goes once the dialog has closed after a removal: the row it came from is gone. */
  onClosedAfterRemoval: () => HTMLElement | null;
}

/**
 * Asks before a section leaves the watchlist (WL-17, map D7): an alert may be on, and removing turns
 * it off. Focus starts on "Keep watching". While the removal runs the dialog cannot be dismissed,
 * so its outcome is never hidden; a failure leaves it open to try again or back out (WL-18).
 */
export function StopWatchingDialog({ item, open, used, asOf, onOpenChange, onConfirm, onClosedAfterRemoval }: StopWatchingDialogProps) {
  const [pending, setPending] = useState(false);
  const removed = useRef(false);
  if (item === null) return null;
  const name = sectionName(item.section);

  const confirm = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      if (await onConfirm(item)) {
        removed.current = true;
        onOpenChange(false);
      }
    } catch {
      // The failure has its toast; the dialog stays so the student can try again or keep watching.
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent
        onOpenAutoFocus={() => {
          removed.current = false;
        }}
        onCloseAutoFocus={(event) => {
          if (!removed.current) return;
          const target = onClosedAfterRemoval();
          if (target === null) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            <CodeText text={`Stop watching ${name}?`} />
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="grid grid-cols-1 gap-2">
              <p>{consequence(item, asOf)}</p>
              <p className="text-small text-muted-foreground">
                It frees a slot: <span className="font-mono tabular">{Math.max(0, used - 1)}</span> of{" "}
                <span className="font-mono tabular">{SLOTS}</span> used after this.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Keep watching</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} aria-busy={pending || undefined} onClick={(event) => void confirm(event)}>
            {pending ? <Stepper /> : <RemoveIcon />}
            {pending ? "Stopping…" : "Stop watching"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
