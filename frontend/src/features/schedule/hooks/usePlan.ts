import { useEffect, useMemo } from "react";
import type { Weekday } from "@/domain/dayPattern";
import type { Schedule } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { type CourseSlot, type PlanConflict, planConflicts } from "@/features/course-kit";
import { classDays, shelfSections } from "../lib/blocks";
import { assignCourseColours } from "../lib/colours";
import { type ReportedConflict, serverOnlyConflicts } from "../lib/conflicts";
import type { ClassSpan } from "../lib/term";
import { backToBackWalks, type Walk } from "../lib/walks";
import type { ProposedSection } from "../lib/week";
import { saveColours, useStoredColours } from "../stores/courseColoursStore";

/** Everything the page derives from the schedule on screen. */
export interface Plan {
  schedule: Schedule;
  sections: Section[];
  /** Course titles by course code, from the schedule's rows. */
  titles: ReadonlyMap<string, string>;
  /** Numbered, date-aware, the same numbers as every section row in the app (course kit). */
  conflicts: PlanConflict[];
  /** Conflicts only the server reports (BE-05). */
  reported: ReportedConflict[];
  slotOf: (courseId: string) => CourseSlot;
  slots: ReadonlyMap<string, CourseSlot>;
  span: ClassSpan | null;
  shelf: Section[];
  walks: Walk[];
  /** Days the plan's classes and its proposals meet on. */
  days: Weekday[];
}

/**
 * The schedule on screen, worked out once per change: its conflicts, colours, class dates, shelf and
 * walks. A course seen for the first time is given its colour here and the colour is remembered
 * (SC-38); a course only a proposal brings gets a colour to show but none is stored for it.
 */
export function usePlan(schedule: Schedule, proposals: readonly ProposedSection[], span: ClassSpan | null): Plan {
  const stored = useStoredColours();
  const plan = useMemo(() => {
    const byAddOrder = [...schedule.entries].sort((a, b) => a.rowId - b.rowId);
    const sections = byAddOrder.map((entry) => entry.section);
    const planned = sections.map((section) => section.courseId);
    const colours = assignCourseColours([...planned, ...proposals.map((proposal) => proposal.section.courseId)], stored);
    const keep = Object.fromEntries(Object.entries(colours.added).filter(([courseId]) => planned.includes(courseId)));
    const titles = new Map(schedule.entries.flatMap((entry) => (entry.courseTitle === null ? [] : [[entry.section.courseId, entry.courseTitle] as const])));
    const conflicts = planConflicts(sections);
    return {
      keep,
      value: {
        schedule,
        sections,
        titles,
        conflicts,
        reported: serverOnlyConflicts(schedule.conflicts, conflicts),
        slots: colours.slots,
        slotOf: (courseId: string) => colours.slots.get(courseId) ?? 1,
        span,
        shelf: shelfSections(sections),
        walks: backToBackWalks(sections, schedule.commutes),
        days: classDays([...sections, ...proposals.map((proposal) => proposal.section)]),
      } satisfies Plan,
    };
  }, [schedule, proposals, span, stored]);

  const { keep } = plan;
  useEffect(() => {
    saveColours(keep);
  }, [keep]);
  return plan.value;
}
