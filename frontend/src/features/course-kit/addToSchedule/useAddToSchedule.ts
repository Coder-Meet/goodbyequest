import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  mutationKeys,
  queryKeys,
  type Term,
  useAddSection,
  useCreateSchedule,
  useEnsureDefaultSchedule,
  userMessage,
  useSchedules,
} from "@/api";
import { routes } from "@/app/routes";
import type { Schedule } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { notify } from "@/lib/notify";
import { sectionName } from "../lib/sectionText";
import { addFailureReason, FIRST_SCHEDULE_NAME, isDuplicate, nextScheduleName } from "./messages";

/** AS-07: the server's warnings are whole sentences ("CS 341: Missing required TUT section…"), so they stay 8 s. */
const WARNING_STAYS_MS = 8000;

/** Where the student chose to put the section in the dialog. */
export type ScheduleChoice = { kind: "existing"; schedule: Schedule } | { kind: "new" };

/** What `AddToScheduleDialog` takes; the hook keeps the state, the page renders the dialog once. */
export interface AddToScheduleDialogState {
  /** The section being placed; the dialog is open while it is set. */
  section: Section | null;
  schedules: readonly Schedule[];
  term: Term;
  submitting: boolean;
  onChoose: (choice: ScheduleChoice) => void;
  onCancel: () => void;
}

/** How an add began: in the dialog, straight away, or not at all (that section is already on its way). */
export type AddStart = "asking" | "adding" | "ignored";

export interface AddToSchedule {
  /**
   * Adds a section to one of the term's schedules (AS-01 to AS-04): with none it creates "My First
   * Schedule", with one it adds straight away, with more it asks in the dialog. A second call for a
   * section already on its way is ignored, so a double click adds once (AS-11, CO-35).
   */
  add: (section: Section) => AddStart;
  isAdding: (classNumber: number) => boolean;
  dialog: AddToScheduleDialogState;
}

/**
 * Waits until the schedule lists show the edit, so the row does not offer "Schedule" again in
 * between. The data layer refetches them when the last schedule edit settles; this joins that
 * refetch instead of starting another, and does not wait while other edits are still running.
 */
async function listShowsEdit(queryClient: QueryClient, termCode: string): Promise<void> {
  if (queryClient.isMutating({ mutationKey: mutationKeys.scheduleEdit() }) > 0) return;
  await queryClient.invalidateQueries({ queryKey: queryKeys.scheduleList(termCode) }, { cancelRefetch: false });
}

export function useAddToSchedule(term: Term): AddToSchedule {
  const schedules = useSchedules(term.code);
  const ensureDefault = useEnsureDefaultSchedule(term.code);
  const createSchedule = useCreateSchedule();
  const addSection = useAddSection();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // The ref answers at once, before a re-render, so a second click in the same frame is refused;
  // the state draws the pending buttons.
  const inFlight = useRef(new Set<number>());
  const [adding, setAdding] = useState<ReadonlySet<number>>(() => new Set());
  const [placing, setPlacing] = useState<Section | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const track = useCallback(async (classNumber: number, work: () => Promise<void>) => {
    inFlight.current.add(classNumber);
    setAdding(new Set(inFlight.current));
    try {
      await work();
    } finally {
      inFlight.current.delete(classNumber);
      setAdding(new Set(inFlight.current));
    }
  }, []);

  /** Adds and reports the outcome in one toast. `created` names a schedule this flow just made (AS-13). */
  const addTo = useCallback(
    async (schedule: Schedule, section: Section, created: boolean) => {
      const name = sectionName(section);
      try {
        const { warnings } = await addSection.mutateAsync({ scheduleId: schedule.id, section });
        await listShowsEdit(queryClient, term.code);
        notify.success(created ? `Created ${schedule.name} and added ${name}.` : `Added ${name} to ${schedule.name}.`, {
          action: { label: "View schedule", onClick: () => navigate(routes.schedule(schedule.id)) },
        });
        for (const warning of warnings) notify.warning(warning, { duration: WARNING_STAYS_MS });
      } catch (error) {
        if (created) notify.error(`Created ${schedule.name}, but ${name} wasn’t added. ${addFailureReason(error)}`);
        else if (isDuplicate(error)) notify.info(`${name} is already in ${schedule.name}.`);
        else notify.error(addFailureReason(error));
      }
    },
    [addSection, navigate, queryClient, term.code],
  );

  const add = useCallback(
    (section: Section): AddStart => {
      if (inFlight.current.has(section.classNumber)) return "ignored";
      // With a choice to make, ask at once: the button never turns pending, so its focus is kept
      // for the dialog to give back.
      if ((schedules.data?.length ?? 0) > 1) {
        setPlacing(section);
        return "asking";
      }
      void track(section.classNumber, async () => {
        let loaded = schedules.data;
        if (loaded === undefined) {
          // The list is still loading (or failed): join that request rather than starting another.
          const result = await schedules.refetch({ cancelRefetch: false });
          if (result.data === undefined) {
            notify.error(`Couldn’t load your ${term.label} schedules, so ${sectionName(section)} wasn’t added. ${userMessage(result.error)}`);
            return;
          }
          loaded = result.data;
        }
        const [only, ...others] = loaded;
        if (only === undefined) {
          // Shared with the Schedule page's own first schedule, so the two create one between them.
          // Its failure is toasted by the data layer.
          const first = await ensureDefault.mutateAsync({ name: FIRST_SCHEDULE_NAME }).catch(() => null);
          if (first !== null) await addTo(first, section, false);
        } else if (others.length === 0) {
          await addTo(only, section, false);
        } else {
          setPlacing(section);
        }
      });
      return "adding";
    },
    [addTo, ensureDefault, schedules, term.label, track],
  );

  const onChoose = useCallback(
    (choice: ScheduleChoice) => {
      if (placing === null || submitting) return;
      const section = placing;
      setSubmitting(true);
      void (async () => {
        try {
          if (choice.kind === "existing") {
            await addTo(choice.schedule, section, false);
            return;
          }
          // A failed creation is toasted by the data layer; nothing was added, so the dialog closes.
          const name = nextScheduleName(schedules.data ?? []);
          const created = await createSchedule.mutateAsync({ termCode: term.code, name }).then(
            (schedule) => schedule ?? "unreadable",
            () => null,
          );
          if (created === "unreadable") {
            // Made, but its answer and the list could not be read: there is no id to add to.
            notify.error(`Created ${name}, but ${sectionName(section)} wasn’t added. Add it to ${name} once your schedules load.`);
          } else if (created !== null) {
            await addTo(created, section, true);
          }
        } finally {
          setSubmitting(false);
          setPlacing(null);
        }
      })();
    },
    [addTo, createSchedule, placing, schedules.data, submitting, term.code],
  );

  const onCancel = useCallback(() => {
    if (!submitting) setPlacing(null);
  }, [submitting]);

  return {
    add,
    isAdding: (classNumber) => adding.has(classNumber),
    dialog: { section: placing, schedules: schedules.data ?? [], term, submitting, onChoose, onCancel },
  };
}
