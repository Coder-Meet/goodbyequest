import { useId } from "react";
import { SeatCount } from "@/components/common/SeatCount";
import { StatusBadge } from "@/components/common/StatusBadge";
import type { Section } from "@/domain/section";
import { limits } from "@/content/limits";
import { cn } from "@/lib/cn";
import { ScheduleAction } from "../addToSchedule/ScheduleAction";
import type { AddStart } from "../addToSchedule/useAddToSchedule";
import type { SectionPlanState } from "../lib/plan";
import { sectionName } from "../lib/sectionText";
import type { WatchState } from "../lib/watch";
import { nothingPosted, whereAndWho } from "../lib/where";
import { PLANNED_EDGE_CLASS } from "../plan/courseColour";
import { WatchButton } from "../watch/WatchButton";
import { MeetingTime } from "./MeetingTime";
import { ClashLine, ConflictLine, SectionNote, WatchlistFullLine } from "./SectionNote";
import { SectionTypeBadge } from "./SectionTypeBadge";

/**
 * `list`: Courses, 40px rows, a note that may run under the seats. `detail`: the course page, 44px
 * rows, a note that stops before the dashed live-seat rules.
 */
export type SectionListVariant = "list" | "detail";

/**
 * The columns of DESIGN-SPEC d.3: tag 84, class 48, days and time 150–180, room and instructor 1fr,
 * seats 88, status 100, actions 200. From 768 to 1023px the room column is left out, and the days and
 * time may take two lines, so the row fits the 664px a 768px screen leaves it; under 768px a row is
 * two lines with the actions on the right.
 */
export const sectionGridClass = cn(
  "grid grid-cols-[86px_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 [grid-template-areas:'tag_when_act'_'seats_st_act'_'ww_ww_ww'_'note_note_note']",
  "tablet:grid-cols-[82px_44px_minmax(88px,1fr)_88px_100px_200px] tablet:gap-x-3 tablet:gap-y-0 tablet:[grid-template-areas:none]",
  "lg:grid-cols-[84px_48px_minmax(150px,180px)_minmax(120px,1fr)_88px_100px_200px]",
);

export interface SectionRowPending {
  add: boolean;
  remove: boolean;
  watch: boolean;
}

export interface SectionRowProps {
  /** With the live seat numbers already in it, when the page has them. */
  section: Section;
  plan: SectionPlanState;
  watch: WatchState;
  variant: SectionListVariant;
  pending: SectionRowPending;
  onAdd: () => AddStart;
  onRemove: () => void;
  onWatch: () => void;
}

/**
 * One section (CO-29 to CO-35, DESIGN-SPEC e, Section row): its type and code, class number, when it
 * meets, room and instructor ("Not posted" when UW has posted neither), seats over a meter, the
 * status as a mark and a word, and the actions. Under it, the facts a student needs before acting:
 * a clash with the active plan, the plan's own numbered conflict, or why Watch is off. Phones get two
 * lines with the actions on the right.
 */
export function SectionRow({ section, plan, watch, variant, pending, onAdd, onRemove, onWatch }: SectionRowProps) {
  const noteId = useId();
  const name = sectionName(section);
  const where = whereAndWho(section);
  const conflict = plan.kind === "planned" ? plan.conflict : null;
  const clashes = plan.kind === "notPlanned" ? plan.clashes : [];
  const watchOff = watch.kind === "canWatch" && watch.slotsFull;
  const hasNote = conflict !== null || clashes.length > 0 || watchOff;

  return (
    <div
      role="row"
      data-class-number={section.classNumber}
      className={cn(
        sectionGridClass,
        "relative items-center border-b border-rule-faint py-2.5 max-tablet:border-border pl-2.5 transition-colors duration-fast last-of-type:border-b-0 ui-hover:bg-muted",
        "tablet:py-0 tablet:pl-0",
        variant === "detail" ? "tablet:min-h-11" : "tablet:min-h-10",
        hasNote && "tablet:pb-[7px]",
        plan.kind === "planned" && PLANNED_EDGE_CLASS[plan.slot],
      )}
    >
      <span role="cell" className="max-tablet:[grid-area:tag]">
        <SectionTypeBadge section={section} />
      </span>
      <span role="cell" title="Class number" className="font-mono text-data text-muted-foreground tabular max-tablet:hidden">
        {section.classNumber}
      </span>
      <span role="cell" className="min-w-0 max-tablet:[grid-area:when]">
        <MeetingTime section={section} />
      </span>
      <span
        role="cell"
        className={cn("min-w-0 truncate text-dense max-tablet:[grid-area:ww] tablet:max-lg:hidden", nothingPosted(where) && "max-tablet:hidden")}
      >
        {where.map((part, index) => (
          <span key={index}>
            {index > 0 && <span className="text-subtle"> · </span>}
            <span className={part.posted ? undefined : "text-subtle"}>{part.text}</span>
          </span>
        ))}
      </span>
      <span
        role="cell"
        className={cn("max-tablet:[grid-area:seats] max-tablet:justify-self-start", variant === "detail" ? "grid justify-items-end max-tablet:justify-items-start" : "justify-self-end")}
      >
        <SeatCount enrolled={section.seats.enrolled} capacity={section.seats.capacity} status={section.seats.status} className="max-tablet:justify-items-start" />
      </span>
      <span role="cell" className="max-tablet:[grid-area:st]">
        {section.seats.status !== "unknown" && <StatusBadge tone={section.seats.status} />}
      </span>
      <span
        role="cell"
        className="flex items-center justify-end gap-2.5 max-tablet:flex-col max-tablet:items-end max-tablet:gap-0.5 max-tablet:[grid-area:act]"
      >
        <WatchButton state={watch} sectionName={name} pending={pending.watch} onWatch={onWatch} describedBy={watchOff ? noteId : undefined} />
        <ScheduleAction
          plan={plan}
          sectionName={name}
          adding={pending.add}
          removing={pending.remove}
          onAdd={onAdd}
          onRemove={onRemove}
          describedBy={clashes.length > 0 ? noteId : undefined}
        />
      </span>
      {hasNote && (
        <SectionNote
          id={noteId}
          className={cn(
            "max-tablet:[grid-area:note] max-tablet:mt-0.5 tablet:row-start-2 tablet:-mt-[3px] tablet:min-h-5",
            // Under the days, room, seats and status in a list; on the course page it stops before the live-seat rules.
            variant === "detail" ? "tablet:col-[2/4] lg:col-[2/5]" : "tablet:col-[3/6] lg:col-[3/7]",
          )}
        >
          {conflict !== null && plan.kind === "planned" && (
            <ConflictLine conflict={conflict} scheduleId={plan.scheduleId} scheduleName={plan.scheduleName} />
          )}
          {clashes.length > 0 && <ClashLine clashes={clashes} />}
          {watchOff && <WatchlistFullLine slots={limits.watchlistPerTerm} />}
        </SectionNote>
      )}
    </div>
  );
}
