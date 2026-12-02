import { Fragment, useCallback, useId, useRef, useState } from "react";
import type { Term } from "@/api";
import { ShowMore } from "@/components/common/ShowMore";
import type { LiveSeats } from "@/domain/course";
import type { Section } from "@/domain/section";
import { cn } from "@/lib/cn";
import { AddToScheduleDialog } from "../addToSchedule/AddToScheduleDialog";
import { groupSections } from "../lib/order";
import { nothingPosted, whereAndWho } from "../lib/where";
import { SectionRow, type SectionListVariant, sectionGridClass } from "./SectionRow";
import { SectionTypeHead } from "./SectionTypeBadge";
import { useSectionActions } from "./useSectionActions";

export interface SectionListProps {
  sections: readonly Section[];
  term: Term;
  /** The table's accessible name: "CS 341 sections". */
  label: string;
  variant?: SectionListVariant;
  /** Rows shown while collapsed (2 on Courses, CO-28; 4 on the course page, CD-12). All when left out. */
  maxVisible?: number;
  /** Controlled expansion, for a page that remembers it per course (CO-28) or resets it (CD-17). */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /**
   * Where "Show all 9" goes: under the list, or nowhere when the page puts its own `ShowMore` (with
   * `controls={id}`) in the course row's head, as Courses does.
   */
  toggle?: "below" | "none";
  /** The table's id, for a `ShowMore` the page places elsewhere. */
  id?: string;
  /** Live seats from `useLiveSeats`: their numbers replace the stored ones, and the dashed rules mark them. */
  live?: LiveSeats | null;
  /** The live seats are being asked for again: the numbers stay and the table says it is busy. */
  refreshing?: boolean;
  className?: string;
}

const headClass = "type-label whitespace-nowrap";

/** The stored section with the live numbers for its class number, when there are any. */
function withLiveSeats(section: Section, live: LiveSeats | null): Section {
  const seats = live?.isLive === true ? live.byClassNumber.get(section.classNumber) : undefined;
  return seats === undefined ? section : { ...section, seats };
}

/**
 * A course's sections as a table (map 3.5, DESIGN-SPEC e, Section row), in UW's order: lectures
 * first, then by number; keyed by class number, so two sections with the same code both show
 * (CO-37). On the course page the types are grouped under their own heads ("Tutorials 4") and
 * live seats sit between two dashed rules. Renders nothing for no sections: the page says "Not
 * offered" in its own words.
 */
export function SectionList({
  sections,
  term,
  label,
  variant = "list",
  maxVisible,
  expanded,
  onExpandedChange,
  toggle = "below",
  id,
  live = null,
  refreshing = false,
  className,
}: SectionListProps) {
  const ownId = useId();
  const tableId = id ?? ownId;
  const [ownExpanded, setOwnExpanded] = useState(false);
  const isExpanded = expanded ?? ownExpanded;
  const setExpanded = onExpandedChange ?? setOwnExpanded;
  const actions = useSectionActions(term);
  const table = useRef<HTMLDivElement>(null);
  const rowAction = useCallback(
    (classNumber: number) => table.current?.querySelector<HTMLElement>(`[data-class-number="${classNumber}"] [data-row-action]`) ?? null,
    [],
  );

  if (sections.length === 0) return null;

  const groups = groupSections(sections.map((section) => withLiveSeats(section, live)));
  const collapsible = maxVisible !== undefined && sections.length > maxVisible;
  const limit = collapsible && !isExpanded ? maxVisible : Number.POSITIVE_INFINITY;
  const grouped = variant === "detail" && groups.length > 1;

  let shown = 0;
  const visibleGroups = groups
    .map((group) => {
      const rows = group.sections.slice(0, Math.max(0, limit - shown));
      shown += rows.length;
      return { ...group, rows };
    })
    .filter((group) => group.rows.length > 0);
  const anyUnposted = visibleGroups.some((group) => group.rows.some((section) => nothingPosted(whereAndWho(section))));
  // A list shows its column heads once opened up; a collapsed one keeps them for screen readers only.
  const headVisible = variant === "detail" || (collapsible && isExpanded);
  const liveRules = variant === "detail" && live?.isLive === true;

  return (
    <div className={className}>
      <div ref={table} role="table" id={tableId} aria-label={label} aria-busy={refreshing || undefined} className="relative">
        <div
          role="row"
          className={cn(
            sectionGridClass,
            "items-center border-b border-border",
            variant === "detail" ? "min-h-[34px]" : "min-h-[30px]",
            headVisible ? "max-tablet:sr-only" : "sr-only",
          )}
        >
          <span role="columnheader" className={headClass}>
            Section
          </span>
          <span role="columnheader" className={headClass}>
            Class
          </span>
          {/* Its column narrows to 88px on a 768px screen, where the label takes two lines like the cells under it. */}
          <span role="columnheader" className={cn(headClass, "tablet:max-lg:whitespace-normal")}>
            Days and time
          </span>
          <span role="columnheader" className={cn(headClass, "tablet:max-lg:hidden")}>
            Room, instructor
          </span>
          <span role="columnheader" className={cn(headClass, "text-right")}>
            Seats
          </span>
          <span role="columnheader" className={headClass}>
            Status
          </span>
          <span role="columnheader" className="sr-only">
            Actions
          </span>
        </div>
        {visibleGroups.map((group, index) => (
          <Fragment key={group.key}>
            {grouped && group.type !== null && group.word !== null && (
              <div role="row" className={cn("flex min-h-8 items-center border-b border-border pb-0.5", index === 0 ? "pt-1.5" : "pt-2.5")}>
                <span role="cell">
                  <SectionTypeHead type={group.type} word={group.word} count={group.sections.length} />
                </span>
              </div>
            )}
            {group.rows.map((section) => (
              <SectionRow key={section.classNumber} section={section} variant={variant} {...actions.rowFor(section)} />
            ))}
          </Fragment>
        ))}
        {liveRules && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-[318px] z-[1] w-[100px] border-x border-dashed border-subtle max-tablet:hidden"
          />
        )}
      </div>
      {anyUnposted && <p className="pt-2 text-small text-muted-foreground tablet:hidden">Rooms and instructors are not posted yet.</p>}
      {collapsible && toggle === "below" && (
        <ShowMore
          expanded={isExpanded}
          onExpandedChange={setExpanded}
          total={sections.length}
          collapsedCount={maxVisible}
          controls={tableId}
          className="mt-2"
        />
      )}
      <AddToScheduleDialog {...actions.dialog} returnFocusTo={rowAction} />
    </div>
  );
}
