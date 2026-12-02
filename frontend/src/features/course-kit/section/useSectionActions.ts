import { useCallback, useRef, useState } from "react";
import { type Term, useAddSection, useRemoveSection } from "@/api";
import type { Section } from "@/domain/section";
import { notify } from "@/lib/notify";
import { addFailureReason } from "../addToSchedule/messages";
import { type AddStart, type AddToScheduleDialogState, useAddToSchedule } from "../addToSchedule/useAddToSchedule";
import { type ActivePlan, planStateFor, type SectionPlanState } from "../lib/plan";
import { sectionName } from "../lib/sectionText";
import type { WatchState } from "../lib/watch";
import { useActivePlan } from "../plan/useActivePlan";
import { useWatchSection } from "../watch/useWatchSection";
import type { SectionRowPending } from "./SectionRow";

/** Everything one `SectionRow` needs, bound to its section. */
export interface SectionRowBinding {
  plan: SectionPlanState;
  watch: WatchState;
  pending: SectionRowPending;
  onAdd: () => AddStart;
  onRemove: () => void;
  onWatch: () => void;
}

export interface SectionActions {
  /** The schedule rows are checked against; null until the term has one. */
  plan: ActivePlan | null;
  rowFor: (section: Section) => SectionRowBinding;
  /** Spread into one `<AddToScheduleDialog />`. */
  dialog: AddToScheduleDialogState;
}

/**
 * The actions of a set of section rows, wired to the data layer: add to a schedule, take out of the
 * active plan (at once, with Undo; it comes back if the server refuses), and watch. For pages that
 * draw rows themselves; `SectionList` uses it for its own.
 */
export function useSectionActions(term: Term): SectionActions {
  const { plan } = useActivePlan(term);
  const adder = useAddToSchedule(term);
  const watcher = useWatchSection(term);
  const removeSection = useRemoveSection();
  const addSection = useAddSection();
  const removing = useRef(new Set<number>());
  const [removingNow, setRemovingNow] = useState<ReadonlySet<number>>(() => new Set());

  const remove = useCallback(
    (section: Section, scheduleId: number, scheduleName: string) => {
      const { classNumber } = section;
      if (removing.current.has(classNumber)) return;
      removing.current.add(classNumber);
      setRemovingNow(new Set(removing.current));
      const name = sectionName(section);
      const settled = () => {
        removing.current.delete(classNumber);
        setRemovingNow(new Set(removing.current));
      };
      // Promises, not `mutate` callbacks: those fire only for the latest call, and two rows can be
      // taken out one after the other. A refused removal is put back and toasted by the data layer.
      const { mutateAsync: removeAsync } = removeSection;
      const { mutateAsync: addAsync } = addSection;
      void removeAsync({ scheduleId, classNumber })
        .then(
          () =>
            notify.success(`Removed ${name} from ${scheduleName}.`, {
              action: {
                label: "Undo",
                onClick: () => {
                  addAsync({ scheduleId, section }).catch((error: unknown) => notify.error(addFailureReason(error)));
                },
              },
            }),
          () => undefined,
        )
        .finally(settled);
    },
    [addSection, removeSection],
  );

  const rowFor = useCallback(
    (section: Section): SectionRowBinding => {
      const state = planStateFor(section, plan);
      return {
        plan: state,
        watch: watcher.stateFor(section),
        pending: {
          add: adder.isAdding(section.classNumber),
          remove: removingNow.has(section.classNumber),
          watch: watcher.isPending(section.classNumber),
        },
        onAdd: () => adder.add(section),
        onRemove: () => {
          if (state.kind === "planned") remove(section, state.scheduleId, state.scheduleName);
        },
        onWatch: () => watcher.watch(section),
      };
    },
    [adder, plan, remove, removingNow, watcher],
  );

  return { plan, rowFor, dialog: adder.dialog };
}
