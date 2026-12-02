import { type ReactNode, useState } from "react";
import { AddIcon } from "@/components/common/icons";
import { useRovingRadio } from "@/components/common/useRovingRadio";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, dialogActionClassName } from "@/components/ui/dialog";
import type { Schedule } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { clashesWith } from "../lib/clash";
import { sectionName, typeWord } from "../lib/sectionText";
import { ClashLine } from "../section/SectionNote";
import { nextScheduleName } from "./messages";
import type { AddToScheduleDialogState } from "./useAddToSchedule";

const NEW = "new";

interface Option {
  schedule: Schedule;
  /** The section is in this schedule already, so it cannot be chosen. */
  hasIt: boolean;
  /** Another section of the same course and type it already holds: adding makes two lectures. */
  sameType: Section | null;
}

function optionsFor(section: Section, schedules: readonly Schedule[]): Option[] {
  return schedules.map((schedule) => {
    const sections = schedule.entries.map((entry) => entry.section);
    return {
      schedule,
      hasIt: sections.some((planned) => planned.classNumber === section.classNumber),
      sameType:
        sections.find(
          (planned) =>
            planned.classNumber !== section.classNumber &&
            planned.courseId === section.courseId &&
            planned.type !== null &&
            planned.type === section.type,
        ) ?? null,
    };
  });
}

/**
 * "Add CS 341 LEC 003 to which schedule?" (AS-03 to AS-06, DESIGN-SPEC e, Dialog): the term's
 * schedules as a choice, each with its size and what the section would clash with there, the ones
 * that already hold it shown but not offered, and "New schedule". Escape, the scrim and Cancel close
 * it without adding; focus stays inside and goes back to the Schedule button. It stays open until an
 * add it started has finished, so the outcome is never hidden.
 */
export interface AddToScheduleDialogProps extends AddToScheduleDialogState {
  /**
   * The control to give focus to once the dialog has closed, for the section it placed. The Schedule
   * button that opened it is gone after a successful add ("In Plan A · Remove" took its place).
   */
  returnFocusTo?: (classNumber: number) => HTMLElement | null;
}

export function AddToScheduleDialog({ section, schedules, term, submitting, onChoose, onCancel, returnFocusTo }: AddToScheduleDialogProps) {
  // The last section placed stays drawn while the dialog animates out.
  const [shown, setShown] = useState(section);
  if (section !== null && section !== shown) setShown(section);

  return (
    <Dialog
      open={section !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {shown !== null && (
        <DialogContent
          // A fresh choice for each section placed.
          key={shown.classNumber}
          onEscapeKeyDown={(event) => submitting && event.preventDefault()}
          onPointerDownOutside={(event) => submitting && event.preventDefault()}
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo?.(shown.classNumber);
            if (target == null) return;
            event.preventDefault();
            target.focus();
          }}
        >
          <ChoiceForm section={shown} schedules={schedules} termLabel={term.label} submitting={submitting} onChoose={onChoose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

interface ChoiceFormProps {
  section: Section;
  schedules: readonly Schedule[];
  termLabel: string;
  submitting: boolean;
  onChoose: AddToScheduleDialogState["onChoose"];
}

function ChoiceForm({ section, schedules, termLabel, submitting, onChoose }: ChoiceFormProps) {
  const name = sectionName(section);
  const options = optionsFor(section, schedules);
  const choosable = options.filter((option) => !option.hasIt);
  const values = [...choosable.map((option) => String(option.schedule.id)), NEW];
  const [picked, setChoice] = useState<string>(values[0] ?? NEW);
  // A schedule deleted elsewhere while the dialog is open (AS-12) cannot stay chosen.
  const choice = values.includes(picked) ? picked : (values[0] ?? NEW);
  const { onKeyDown, optionProps } = useRovingRadio(values, choice, setChoice);
  const chosen = choosable.find((option) => String(option.schedule.id) === choice)?.schedule ?? null;
  const newName = nextScheduleName(schedules);

  const submit = () => onChoose(chosen === null ? { kind: "new" } : { kind: "existing", schedule: chosen });
  const action = chosen === null ? `Create ${newName} and add` : `Add to ${chosen.name}`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          Add <span className="cx">{name}</span> to which schedule?
        </DialogTitle>
        <DialogDescription>Your {termLabel} schedules.</DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-0 px-0 pb-0">
        <div role="radiogroup" aria-label={`Schedules for ${name}`} onKeyDown={onKeyDown} className="grid border-t border-border">
          {options.map((option) =>
            option.hasIt ? (
              <OptionRow
                key={option.schedule.id}
                title={option.schedule.name}
                count={option.schedule.entries.length}
                note={
                  <span className="text-small text-muted-foreground">
                    Has <span className="cx">{name}</span> already
                  </span>
                }
              />
            ) : (
              <OptionRow
                key={option.schedule.id}
                title={option.schedule.name}
                count={option.schedule.entries.length}
                radio={optionProps(String(option.schedule.id))}
                note={optionNote(section, option)}
              />
            ),
          )}
          <OptionRow
            title="New schedule"
            icon
            radio={optionProps(NEW)}
            note={choice === NEW ? <span className="text-small text-muted-foreground">Called {newName}; rename it on the Schedule page.</span> : null}
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary" disabled={submitting}>
            Cancel
          </Button>
        </DialogClose>
        <Button pending={submitting} onClick={submit} className={dialogActionClassName}>
          {submitting ? "Adding…" : action}
        </Button>
      </DialogFooter>
    </>
  );
}

/** What the section would meet with in this schedule, and a second section of the same type it would make. */
function optionNote(section: Section, option: Option): ReactNode {
  const clashes = clashesWith(
    section,
    option.schedule.entries.map((entry) => entry.section),
  );
  const word = option.sameType === null ? null : typeWord(option.sameType);
  if (clashes.length === 0 && option.sameType === null) return null;
  return (
    <>
      {clashes.length > 0 && <ClashLine clashes={clashes} stacked />}
      {option.sameType !== null && word !== null && (
        <span className="text-small text-muted-foreground">
          Already has <span className="cx">{sectionName(option.sameType)}</span>, another {word.toLowerCase()}.
        </span>
      )}
    </>
  );
}

/** What `useRovingRadio` hands each choosable option. */
interface RadioProps {
  ref: (element: HTMLButtonElement | null) => void;
  "aria-checked": boolean;
  tabIndex: number;
  onClick: () => void;
}

interface OptionRowProps {
  title: string;
  count?: number;
  icon?: boolean;
  /** Without it the row is shown but cannot be chosen. */
  radio?: RadioProps;
  note: ReactNode;
}

/** A 44px row (DESIGN-SPEC e, rows): the name, its size on the right, its notes under it. Chosen: tint and a 2px edge. */
function OptionRow({ title, count, icon = false, radio, note }: OptionRowProps) {
  const disabled = radio === undefined;
  return (
    <button
      type="button"
      role="radio"
      ref={radio?.ref}
      aria-checked={radio?.["aria-checked"] ?? false}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      tabIndex={radio?.tabIndex ?? -1}
      onClick={radio?.onClick}
      className={cn(
        "grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-border px-4 py-2 text-left text-ui last:border-b-0",
        "transition-colors duration-fast focus-visible:outline-offset-[-2px]",
        disabled ? "cursor-not-allowed text-muted-foreground" : "ui-hover:bg-muted",
        "aria-checked:bg-primary-tint aria-checked:shadow-[inset_2px_0_0_hsl(var(--ring))]",
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-2 font-medium">
        {icon && <AddIcon size={16} />}
        <span className="min-w-0">{title}</span>
      </span>
      <span className="text-small text-muted-foreground">{count === undefined ? null : plural(count, "section")}</span>
      {note !== null && <span className="col-span-2 grid gap-0.5">{note}</span>}
    </button>
  );
}
