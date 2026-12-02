import { type FormEvent, useState } from "react";
import { Field } from "@/components/common/Field";
import { ConfirmDialog } from "@/components/states/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Schedule } from "@/domain/schedule";
import { plural } from "@/lib/format";

/** Names are short labels a student reads in a menu. */
const NAME_LIMIT = 60;

export interface NameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  pendingLabel: string;
  initial: string;
  /** Shown in an empty box: the name a blank new schedule gets. */
  placeholder?: string;
  /**
   * Gets the trimmed name. A blank name is the caller's to read (a new schedule takes the next
   * "Schedule N"; a rename is cancelled, SC-09). Resolves when done; the dialog then closes.
   */
  onSubmit: (name: string) => Promise<void>;
}

/**
 * New and Rename (SC-09, SC-13; spec f `?state=new`, `rename`): one field, Enter saves, Escape
 * cancels. Mount it when it opens, so it starts from `initial` each time.
 */
export function NameDialog({ open, onOpenChange, title, submitLabel, pendingLabel, initial, placeholder, onSubmit }: NameDialogProps) {
  const [name, setName] = useState(initial);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      await onSubmit(name.trim());
      onOpenChange(false);
    } catch {
      // The data layer has already said why; the dialog stays so the name is not lost.
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Field label="Name" hint={`Up to ${NAME_LIMIT} characters. Only you see it.`}>
              {(control) => (
                <Input {...control} value={name} onChange={(event) => setName(event.target.value)} maxLength={NAME_LIMIT} placeholder={placeholder} autoComplete="off" autoFocus />
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" pending={pending}>
              {pending ? pendingLabel : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: Schedule;
  /** The schedules that stay, named in the sentence. */
  others: readonly Schedule[];
  onConfirm: () => Promise<void>;
}

/** Delete asks first (SC-11; spec f `?state=delete`): what leaves, what is not touched, and that it is final. */
export function DeleteScheduleDialog({ open, onOpenChange, schedule, others, onConfirm }: DeleteScheduleDialogProps) {
  const stays = others.length === 1 ? `${others[0]?.name ?? ""} stays` : `your other ${plural(others.length, "schedule")} stay`;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${schedule.name}?`}
      confirmLabel={`Delete ${schedule.name}`}
      pendingLabel={`Deleting ${schedule.name}…`}
      cancelLabel={`Keep ${schedule.name}`}
      onConfirm={onConfirm}
    >
      <p className="text-ui text-foreground">
        {schedule.entries.length === 0
          ? "It has no sections."
          : `Its ${plural(schedule.entries.length, "section")} ${schedule.entries.length === 1 ? "leaves" : "leave"} this schedule.`}{" "}
        Your watchlist and your chats are not touched, and {stays}.
      </p>
      <p className="text-small">This can’t be undone.</p>
    </ConfirmDialog>
  );
}
