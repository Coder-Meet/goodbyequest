import { type ReactNode, useMemo, useState } from "react";
import {
  type Term,
  useCreateSchedule,
  useDeleteSchedule,
  useFailureWhileRetrying,
  useRemoveCourse,
  useRenameSchedule,
  userMessage,
  useSelectedTerm,
  useTermSampleSections,
} from "@/api";
import { useDocumentTitle } from "@/app/useDocumentTitle";
import { ConfirmDialog } from "@/components/states/ConfirmDialog";
import type { Schedule } from "@/domain/schedule";
import { nextScheduleName, planConflicts, sectionCode } from "@/features/course-kit";
import { plural } from "@/lib/format";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { notify } from "@/lib/notify";
import { ScheduleBoard } from "./components/ScheduleBoard";
import { DeleteScheduleDialog, NameDialog } from "./components/ScheduleDialogs";
import { ScheduleFrame } from "./components/ScheduleFrame";
import { ScheduleHead } from "./components/ScheduleHead";
import { ScheduleMenu } from "./components/ScheduleMenu";
import { revealProposalCard } from "./components/proposalCard";
import { useActiveSchedule } from "./hooks/useActiveSchedule";
import { useLatestReply } from "./hooks/useLatestReply";
import { useScheduleView } from "./hooks/useScheduleView";
import { classSpan } from "./lib/term";
import { listNames } from "./lib/listNames";
import { forgetScheduleConversation } from "./stores/scheduleAiStore";
import { forgetSchedule } from "./stores/scheduleUiStore";
import "./schedule.css";

/** `/app/schedule` (map 2.10, 2.11). The term gate holds the page until a term is chosen. */
export function Component() {
  const term = useSelectedTerm();
  return term === null ? null : <SchedulePage term={term} />;
}

type Dialog = { kind: "new" } | { kind: "rename" } | { kind: "delete" } | { kind: "removeCourse"; courseId: string } | null;

function SchedulePage({ term }: { term: Term }) {
  const { schedules, active, select, firstScheduleError, retryFirst } = useActiveSchedule(term);
  const listLoad = useFailureWhileRetrying(schedules);
  useDocumentTitle(active === null ? null : `${active.name} · Schedule`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const list = schedules.data ?? [];

  const picker = (
    <ScheduleMenu
      schedules={list}
      active={active}
      termLabel={term.label}
      onSelect={select}
      onNew={() => setDialog({ kind: "new" })}
      onRename={() => setDialog({ kind: "rename" })}
      onDelete={() => (list.length <= 1 ? notify.warning("You need at least one schedule.") : setDialog({ kind: "delete" }))}
    />
  );

  if (active === null) {
    const failure = listLoad.failure === null ? null : { message: userMessage(listLoad.failure), retry: () => void schedules.refetch(), retrying: listLoad.retrying };
    const firstFailure = firstScheduleError === null ? null : { message: userMessage(firstScheduleError), retry: retryFirst, retrying: false };
    const problem = failure ?? firstFailure;
    return (
      <>
        <ScheduleHead picker={picker} termLabel={term.label} scheduleCount={null} conflicts={null} waiting={[]} onReview={() => undefined} aiOpen={false} onAskAi={null} />
        <ScheduleFrame
          term={term}
          state={problem === null ? { kind: "loading" } : { kind: "error", message: problem.message, retrying: problem.retrying, onRetry: problem.retry }}
        />
      </>
    );
  }

  return (
    <>
      <OpenSchedule key={active.id} term={term} schedule={active} schedules={list} picker={picker} onRemoveCourse={(courseId) => setDialog({ kind: "removeCourse", courseId })} />
      <ScheduleDialogs dialog={dialog} onClose={() => setDialog(null)} term={term} active={active} schedules={list} onSelect={select} />
    </>
  );
}

interface OpenScheduleProps {
  term: Term;
  schedule: Schedule;
  schedules: readonly Schedule[];
  picker: ReactNode;
  onRemoveCourse: (courseId: string) => void;
}

/** A schedule on screen. Keyed by schedule, so its view settings and its conversation are its own (SC-07, AI-09). */
function OpenSchedule({ term, schedule, schedules, picker, onRemoveCourse }: OpenScheduleProps) {
  const isPhone = useMediaQuery("(max-width: 767px)");
  // The term's class dates come from every schedule of the term, so a new, empty schedule still opens on
  // the real first week (Winter 2027 starts Jan 11) rather than the term code's nominal guess. With no
  // dated section in any of them, a sample of the term's sections gives the dates (lead ruling 13i);
  // the nominal week, with no week number, is left for when nothing is known.
  const termCode = schedule.termCode ?? term.code;
  const planned = useMemo(() => schedules.flatMap((entry) => entry.entries.map((row) => row.section)), [schedules]);
  const plannedDated = planned.some((section) => section.dates !== null);
  const sample = useTermSampleSections(termCode, { enabled: !plannedDated }).data;
  const span = useMemo(() => classSpan(plannedDated || sample === undefined ? planned : [...planned, ...sample], termCode), [planned, plannedDated, sample, termCode]);
  const view = useScheduleView(schedule.id, span, isPhone);
  const latest = useLatestReply(schedule.id);
  const [aiOpen, setAiOpen] = useState(false);
  // The same numbered pairs as the panel and every section row in the app (course kit).
  const conflicts = schedule.entries.length === 0 ? null : planConflicts(schedule.entries.map((entry) => entry.section)).length;

  return (
    <>
      <ScheduleHead
        picker={picker}
        termLabel={term.label}
        scheduleCount={schedules.length}
        conflicts={conflicts}
        waiting={latest.waiting.map((proposal) => proposal.number)}
        onReview={() => {
          setAiOpen(false);
          revealProposalCard();
        }}
        aiOpen={aiOpen}
        onAskAi={() => setAiOpen((open) => !open)}
      />
      <ScheduleBoard
        term={term}
        schedule={schedule}
        span={span}
        scheduleNames={schedules.map((entry) => entry.name)}
        view={view}
        latest={latest}
        aiOpen={aiOpen}
        onAiOpenChange={setAiOpen}
        onRemoveCourse={onRemoveCourse}
      />
    </>
  );
}

interface ScheduleDialogsProps {
  dialog: Dialog;
  onClose: () => void;
  term: Term;
  active: Schedule;
  schedules: readonly Schedule[];
  onSelect: (scheduleId: number) => void;
}

/** New, Rename, Delete and Remove course: each asks or confirms in a dialog, and says what happened. */
function ScheduleDialogs({ dialog, onClose, term, active, schedules, onSelect }: ScheduleDialogsProps) {
  const create = useCreateSchedule();
  const rename = useRenameSchedule();
  const remove = useDeleteSchedule();
  const removeCourse = useRemoveCourse();
  const open = (next: boolean) => !next && onClose();

  switch (dialog?.kind) {
    case undefined:
      return null;
    case "new": {
      const fallback = nextScheduleName(schedules);
      return (
        <NameDialog
          open
          onOpenChange={open}
          title="New schedule"
          submitLabel="Create schedule"
          pendingLabel="Creating…"
          initial=""
          placeholder={fallback}
          onSubmit={async (name) => {
            const wanted = name === "" ? fallback : name;
            const created = await create.mutateAsync({ termCode: term.code, name: wanted });
            // Null: made, but not readable here; the list shows it once it can be read.
            if (created !== null) onSelect(created.id);
            notify.success(`Created ${created?.name ?? wanted}.`);
          }}
        />
      );
    }
    case "rename":
      return (
        <NameDialog
          open
          onOpenChange={open}
          title={`Rename ${active.name}`}
          submitLabel="Save name"
          pendingLabel="Saving…"
          initial={active.name}
          onSubmit={async (name) => {
            if (name === "" || name === active.name) return;
            const renamed = await rename.mutateAsync({ scheduleId: active.id, name });
            notify.success(`Renamed to ${renamed?.name ?? name}.`);
          }}
        />
      );
    case "delete": {
      const others = schedules.filter((schedule) => schedule.id !== active.id);
      return (
        <DeleteScheduleDialog
          open
          onOpenChange={open}
          schedule={active}
          others={others}
          onConfirm={async () => {
            await remove.mutateAsync(active.id);
            forgetSchedule(active.id);
            forgetScheduleConversation(active.id);
            const [next] = others;
            if (next !== undefined) onSelect(next.id);
            notify.success(`Deleted ${active.name}.`);
          }}
        />
      );
    }
    case "removeCourse": {
      const sections = active.entries.filter((entry) => entry.section.courseId === dialog.courseId).map((entry) => entry.section);
      const codes = sections.map(sectionCode);
      return (
        <ConfirmDialog
          open
          onOpenChange={open}
          title={`Remove ${dialog.courseId} from ${active.name}?`}
          confirmLabel={`Remove ${dialog.courseId}`}
          pendingLabel={`Removing ${dialog.courseId}…`}
          cancelLabel={`Keep ${dialog.courseId}`}
          onConfirm={async () => {
            await removeCourse.mutateAsync({ schedule: active, courseId: dialog.courseId });
            notify.success(`Removed ${dialog.courseId} from ${active.name}.`);
          }}
        >
          <p className="text-ui text-foreground">
            Its {plural(sections.length, "section")}, {listNames(codes)}, {sections.length === 1 ? "leaves" : "leave"} {active.name}. Your watchlist is not touched.
          </p>
        </ConfirmDialog>
      );
    }
  }
}
