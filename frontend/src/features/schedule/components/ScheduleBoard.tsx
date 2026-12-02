import { lazy, Suspense, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { type Term, useAddSection, useRemoveSection } from "@/api";
import { routes } from "@/app/routes";
import { EmptyState } from "@/components/states/EmptyState";
import { SkeletonRows } from "@/components/states/Skeletons";
import { Button } from "@/components/ui/button";
import { type LocalDate, localDateToDate } from "@/domain/dates";
import type { Weekday } from "@/domain/dayPattern";
import type { Schedule } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { type CourseSlot, sectionCode, sectionName } from "@/features/course-kit";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { useResizablePanel } from "@/lib/hooks/useResizablePanel";
import { formatDate } from "@/lib/format";
import { notify } from "@/lib/notify";
import { ScheduleAiPanel } from "../ai/ScheduleAiPanel";
import type { LatestReply } from "../hooks/useLatestReply";
import { usePlan } from "../hooks/usePlan";
import type { ScheduleView } from "../hooks/useScheduleView";
import { meetingsOf } from "../lib/blocks";
import { barNote } from "../lib/barNote";
import { isWithin, monthDay, rangeLabel, sameDate, shiftDate, weekDates } from "../lib/calendar";
import { gridHours, isOutside } from "../lib/layout";
import type { ClassSpan } from "../lib/term";
import { addedDays, visibleDays } from "../lib/view";
import { dayColumn, type ProposedSection } from "../lib/week";
import { PANEL_WIDTH, savePanelWidth, usePanelWidth } from "../stores/scheduleUiStore";
import { saveColours } from "../stores/courseColoursStore";
import type { BlockActions } from "./Block";
import { CalendarBar } from "./CalendarBar";
import { cssVars } from "./cssVars";
import { type AgendaActions, DayAgenda } from "./DayAgenda";
import { PROPOSAL_CARD_ID, revealProposalCard } from "./proposalCard";
import { ConflictsSection } from "./panel/ConflictsSection";
import { CoursesSection } from "./panel/CoursesSection";
import { ExportSection } from "./panel/ExportSection";
import { WalksSection } from "./panel/WalksSection";
import { WarningsSection } from "./panel/WarningsSection";
import { HoursNotice, Legend, Shelf } from "./WeekExtras";
import { WeekGrid } from "./WeekGrid";

// The month loads when a student first opens it: its code and styles stay out of the week's first paint.
const MonthView = lazy(() => import("./MonthView").then(({ MonthView: View }) => ({ default: View })));

/** A schedule with no sections (SC-46; spec states, empty schedule): one sentence and the way to Courses. */
function EmptyWeek() {
  return (
    <EmptyState
      title="No courses yet."
      className="bg-calendar"
      action={
        <Button asChild>
          <Link to={routes.courses()}>Browse courses</Link>
        </Button>
      }
    >
      Add sections from a course page, or ask Schedule AI.
    </EmptyState>
  );
}

export interface ScheduleBoardProps {
  term: Term;
  schedule: Schedule;
  /** When the term's classes run, from every schedule of the term. */
  span: ClassSpan | null;
  scheduleNames: readonly string[];
  view: ScheduleView;
  latest: LatestReply;
  aiOpen: boolean;
  onAiOpenChange: (open: boolean) => void;
  /** Asks before taking a whole course out (SC-37). */
  onRemoveCourse: (courseId: string) => void;
}

const PHONE = "(max-width: 767px)";

/** "Jan 11 – Apr 12, 2027". */
function dateRange(start: LocalDate, end: LocalDate): string {
  if (start.year === end.year) return `${monthDay(start)} – ${monthDay(end)}, ${end.year}`;
  return `${formatDate(localDateToDate(start), "monthDayYear")} – ${formatDate(localDateToDate(end), "monthDayYear")}`;
}

/**
 * The open schedule (spec f, Schedule): the calendar bar, the week (or the day, the month, or on a
 * phone the day agenda), the shelf and the legend, and beside it (under it below 1280px) the panel:
 * Schedule AI, conflicts, warnings, courses, walking times and export.
 */
export function ScheduleBoard(props: ScheduleBoardProps) {
  const { term, schedule, span, scheduleNames, view, latest, aiOpen, onAiOpenChange, onRemoveCourse } = props;
  const isPhone = useMediaQuery(PHONE);
  const plan = usePlan(schedule, latest.waiting, span);
  const { settings, date, today } = view;
  const removeSection = useRemoveSection();
  const [removing, setRemoving] = useState<ReadonlySet<number>>(() => new Set());
  const addSection = useAddSection();
  const storedWidth = usePanelWidth();
  const panel = useResizablePanel({
    initial: storedWidth ?? PANEL_WIDTH.initial,
    min: PANEL_WIDTH.min,
    max: PANEL_WIDTH.max,
    edge: "start",
    onCommit: savePanelWidth,
  });

  const putBack = (section: Section) => {
    const name = sectionName(section);
    void addSection.mutateAsync({ scheduleId: schedule.id, section }).then(
      () => notify.success(`Put ${name} back in ${schedule.name}.`),
      (error: unknown) => notify.error(error),
    );
  };

  /**
   * Removes a section at once and offers Undo (SC-35, SC-36). Each call follows its own promise:
   * mutate's own callbacks run only for the latest call, so with two removes in flight the first
   * would lose its pending state and its toast.
   */
  const remove = (section: Section) => {
    const { classNumber } = section;
    const name = sectionName(section);
    setRemoving((current) => new Set(current).add(classNumber));
    void removeSection
      .mutateAsync({ scheduleId: schedule.id, classNumber })
      .then(
        () => notify.success(`Removed ${name} from ${schedule.name}.`, { action: { label: "Undo", onClick: () => putBack(section) } }),
        // The data layer has put the section back and shown the error.
        () => undefined,
      )
      .finally(() =>
        setRemoving((current) => {
          const next = new Set(current);
          next.delete(classNumber);
          return next;
        }),
      );
  };
  const isRemoving = (classNumber: number) => removing.has(classNumber);

  const reviewProposals = () => {
    onAiOpenChange(false);
    revealProposalCard();
  };

  const blockActions: BlockActions = {
    labels: settings.labels,
    slotOf: plan.slotOf,
    titleOf: (courseId) => plan.titles.get(courseId) ?? null,
    datesOf: (section) => (section.dates === null ? null : dateRange(section.dates.start, section.dates.end)),
    onRemove: remove,
    isRemoving,
    onReview: reviewProposals,
  };
  const agendaActions: AgendaActions = {
    slotOf: plan.slotOf,
    replacedOf: (number) => {
      const replaced = latest.waiting.find((proposal) => proposal.number === number)?.replaces ?? null;
      const section = plan.sections.find((candidate) => candidate.classNumber === replaced);
      return section === undefined ? null : sectionCode(section);
    },
    onRemove: (block) => remove(block.section),
    isRemoving,
    onReview: reviewProposals,
  };

  const spans = useMemo(
    () => [...plan.sections, ...latest.waiting.map((proposal) => proposal.section)].flatMap(meetingsOf),
    [plan.sections, latest.waiting],
  );
  const hours = gridHours(settings.hours, spans, settings.fit);
  const fitsHours = (section: Section) => meetingsOf(section).every((meeting) => !isOutside(meeting, hours));
  const outside = settings.fit ? [] : plan.sections.filter((section) => !fitsHours(section));
  // With Fit off the grid keeps the student's hours; what falls outside them is named above it instead.
  const drawn = outside.length === 0 ? plan.sections : plan.sections.filter((section) => !outside.includes(section));
  const proposalsDrawn = settings.fit ? latest.waiting : latest.waiting.filter((proposal) => fitsHours(proposal.section));
  const outsideConflicts = plan.conflicts.filter((conflict) => outside.includes(conflict.a) && outside.includes(conflict.b));
  const days = visibleDays(settings.days, plan.days);
  const classesOn = (day: Weekday) => plan.sections.filter((section) => section.meeting === "scheduled" && section.days.includes(day)).length;
  const added = new Map(addedDays(settings.days, plan.days).map((day) => [day, classesOn(day)]));
  const mode = settings.mode;
  // The phone's day agenda shows its week in the day switcher, so the bar names and steps by the week.
  const agenda = isPhone && mode === "day";
  const dates = mode === "day" ? [date] : weekDates(date, days);
  // A proposal carries no dates (the API's proposals have none), so it is drawn only while the term's classes run.
  const proposalsOn = (shown: LocalDate, proposals: readonly ProposedSection[]) =>
    plan.span === null || isWithin(shown, plan.span.start, plan.span.end) ? proposals : [];
  const columns = dates.map((shown) => dayColumn(shown, drawn, proposalsOn(shown, proposalsDrawn), plan.conflicts));
  const note = barNote({ mode, date, span: plan.span, fit: settings.fit, hours });
  const showsToday =
    mode === "month" ? today.month === date.month && today.year === date.year : dates.some((shown) => sameDate(shown, today));
  // A schedule with nothing on it but Schedule AI's proposals shows the proposals, not the hint.
  const empty = schedule.entries.length === 0 && latest.waiting.length === 0;
  const label = `${schedule.name}, ${mode === "day" ? rangeLabel("day", date, dates) : `week of ${rangeLabel("week", date, dates)}`}`;

  const calendar = () => {
    if (mode === "month") {
      return (
        <Suspense fallback={<SkeletonRows rows={5} label="Loading the month…" />}>
          <MonthView
            plan={plan}
            date={date}
            today={today}
            waiting={latest.waiting}
            compact={isPhone}
            agendaActions={agendaActions}
            onOpenDay={view.openDay}
          />
        </Suspense>
      );
    }
    if (agenda && empty) return <EmptyWeek />;
    if (agenda) {
      const week = weekDates(date, days);
      return (
        <DayAgenda
          columns={week.map((shown) => dayColumn(shown, plan.sections, proposalsOn(shown, latest.waiting), plan.conflicts))}
          selected={date}
          onSelect={view.setDate}
          fromHour={hours.from}
          actions={agendaActions}
        />
      );
    }
    return (
      <WeekGrid
        columns={columns}
        view={mode === "day" ? "day" : "week"}
        compact={isPhone}
        hours={hours}
        today={today}
        added={added}
        justApplied={latest.justApplied}
        label={label}
        actions={blockActions}
        overlay={
          empty ? (
            <div className="sc-float bg-calendar">
              <EmptyWeek />
            </div>
          ) : undefined
        }
      />
    );
  };

  return (
    <div className="sc" style={cssVars({ "--sc-panel": `${panel.size}px` })}>
      <div className="sc-main">
        <CalendarBar
          view={mode}
          step={agenda ? "week" : mode}
          label={agenda ? rangeLabel("week", date, weekDates(date, days)) : rangeLabel(mode, date, dates)}
          note={note}
          showToday={!showsToday}
          onStep={(direction) => (agenda ? view.setDate(shiftDate(date, "week", direction)) : view.step(direction))}
          onToday={() => view.setDate(today)}
          onView={(next) => view.change({ mode: next })}
          settings={settings}
          onSettings={view.change}
        />
        <HoursNotice
          scheduleName={schedule.name}
          outside={outside}
          hours={hours}
          conflictNumbers={outsideConflicts.map((conflict) => conflict.number)}
          onShowAll={() => view.change({ fit: true })}
        />
        {calendar()}
        {mode !== "month" && <Shelf sections={plan.shelf} actions={blockActions} />}
        {!isPhone && !empty && <Legend sections={plan.sections} />}
      </div>
      <aside className="sc-panel" aria-label={`${schedule.name} details`}>
        <div className="sc-resize" aria-label="Panel width" {...panel.handleProps} />
        <div id={PROPOSAL_CARD_ID} tabIndex={-1} className="outline-none">
          <ScheduleAiPanel
            scheduleId={schedule.id}
            scheduleName={schedule.name}
            scheduleNames={scheduleNames}
            term={term}
            latest={latest}
            open={aiOpen}
            onOpenChange={onAiOpenChange}
          />
        </div>
        {!aiOpen && (
          <>
            <ConflictsSection
              conflicts={plan.conflicts}
              reported={plan.reported}
              waiting={latest.waiting}
              onRemove={remove}
              isRemoving={isRemoving}
            />
            <WarningsSection
              scheduleName={schedule.name}
              sections={plan.sections}
              serverWarnings={schedule.warnings}
              term={term}
              onRemove={remove}
              isRemoving={isRemoving}
            />
            <CoursesSection
              scheduleName={schedule.name}
              sections={plan.sections}
              slots={plan.slots}
              onColour={(courseId: string, slot: CourseSlot) => saveColours({ [courseId]: slot - 1 })}
              onRemoveCourse={onRemoveCourse}
            />
            <WalksSection walks={plan.walks} sections={plan.sections} termLabel={term.label} />
            <ExportSection scheduleId={schedule.id} scheduleName={schedule.name} entries={schedule.entries} span={plan.span} />
          </>
        )}
      </aside>
    </div>
  );
}
