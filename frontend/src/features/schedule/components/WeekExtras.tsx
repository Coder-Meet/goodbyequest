import { StatusMark } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import type { Section, SectionType } from "@/domain/section";
import { sectionCode, sectionName, typeWord } from "@/features/course-kit";
import { CodeText } from "@/lib/codeText";
import { formatDays, plural } from "@/lib/format";
import type { HourRange } from "../lib/layout";
import { listNames } from "../lib/listNames";
import { hourLabel } from "../lib/view";
import { type BlockActions, SectionPopover } from "./Block";
import { meetingWords, seatWords } from "./words";

/**
 * The "No set time" shelf under the grid (SC-24, SC-25; spec e): online sections, sections with
 * days but no time, nothing posted. Each is a compact field block that opens its details; nothing
 * is ever drawn on a made-up slot.
 */
export function Shelf({ sections, actions }: { sections: readonly Section[]; actions: BlockActions }) {
  if (sections.length === 0) return null;
  const allOnline = sections.every((section) => section.meeting === "online");
  return (
    <section className="sc-shelf" aria-labelledby="sc-shelf-h">
      <h3 id="sc-shelf-h" className="type-label">
        No set time
      </h3>
      {sections.map((section) => (
        <SectionPopover key={section.classNumber} section={section} proposal={null} actions={actions}>
          <button type="button" className="sc-sblk" data-c={actions.slotOf(section.courseId)}>
            <span className="sr-only">{`${sectionName(section)}, ${meetingWords(section)}, ${seatWords(section.seats)}`}</span>
            <span className="font-mono text-data font-semibold" aria-hidden="true">
              {section.courseId}
            </span>
            <span className="text-small font-medium" aria-hidden="true">
              <span className="font-mono">{sectionCode(section)}</span> · {meetingWords(section)}
            </span>
            <span className="font-mono text-small tabular" aria-hidden="true">
              {seatWords(section.seats, " · ")}
            </span>
          </button>
        </SectionPopover>
      ))}
      <p className="text-small text-muted-foreground">
        {allOnline ? "Online sections with no meeting time sit on this shelf instead of a made-up slot." : "Classes with no posted time get this shelf instead of a made-up slot."}
      </p>
    </section>
  );
}

const LEGEND_TYPES: readonly Exclude<SectionType, "OTHER">[] = ["LEC", "SEM", "LAB", "TUT", "TST"];

/** The legend (spec f): only the types this week holds, then Conflict and Proposed, and the corner rule. */
export function Legend({ sections }: { sections: readonly Section[] }) {
  const present = LEGEND_TYPES.filter((type) => sections.some((section) => (section.type === "OTHER" ? "LEC" : section.type) === type));
  return (
    <div className="sc-legend text-small text-muted-foreground" aria-label="Legend" role="group">
      {present.map((type) => (
        <span key={type}>
          <i className="sc-lg" data-kind={type} aria-hidden="true" />
          {typeWord({ type, code: type })}
        </span>
      ))}
      <span>
        <i className="sc-lg" data-kind="conflict" aria-hidden="true" />
        Conflict
      </span>
      <span>
        <i className="sc-lg" data-kind="proposed" aria-hidden="true" />
        Proposed
      </span>
      <p>
        The block’s top-right corner carries its type, and every block prints it: square for a lecture, rounded for a tutorial, clipped for a lab,
        notched for a seminar; a test is dashed.
      </p>
    </div>
  );
}

/**
 * Classes outside the hours the student chose, with Fit to my classes off (SC-26, spec m.5
 * `?state=hidden`): named, with their times, and nothing removed. "Show all hours" turns Fit back on.
 */
export interface HoursNoticeProps {
  scheduleName: string;
  outside: readonly Section[];
  hours: HourRange;
  /** Conflicts whose two sections are both outside the hours. */
  conflictNumbers: readonly number[];
  onShowAll: () => void;
}

export function HoursNotice({ scheduleName, outside, hours, conflictNumbers, onShowAll }: HoursNoticeProps) {
  if (outside.length === 0) return null;
  const range = `${hourLabel(hours.from)}–${hourLabel(hours.to)}`;
  const meetings = outside.reduce((total, section) => total + section.days.length, 0);
  const times = outside.flatMap((section) => (section.time === null ? [] : [`${section.time.start}–${section.time.end}`]));
  const named = outside.map((section) => `${sectionName(section)} (${formatDays(section.days)} ${section.time === null ? "" : `${section.time.start}–${section.time.end}`})`);
  const conflicts = conflictNumbers.map((number) => String(number).padStart(2, "0"));
  const between = conflicts.length === 0 ? "" : `, and ${conflicts.length === 1 ? "conflict" : "conflicts"} ${listNames(conflicts)} between them`;
  return (
    <div className="sc-note text-dense" role="status">
      <StatusMark tone="unknown" className="self-start mt-1" />
      <p className="max-w-[96ch]">
        <b className="font-semibold">
          {plural(outside.length, "class", "classes")} {outside.length === 1 ? "is" : "are"} outside <span className="font-mono">{range}</span>, the hours you chose.
        </b>{" "}
        <CodeText
          text={`${listNames(named)}: ${plural(meetings, "meeting")}${between}. Nothing is removed from ${scheduleName}.`}
          codes={times}
        />
      </p>
      <Button variant="link" onClick={onShowAll}>
        Show all hours
      </Button>
    </div>
  );
}
