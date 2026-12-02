import { ConflictTag } from "@/components/common/Counts";
import { Button } from "@/components/ui/button";
import type { Section } from "@/domain/section";
import { type PlanConflict, sectionName } from "@/features/course-kit";
import { CodeText } from "@/lib/codeText";
import { formatDays } from "@/lib/format";
import { timeToMinutes } from "@/domain/time";
import type { ReportedConflict } from "../../lib/conflicts";
import type { ProposedSection } from "../../lib/week";
import { clock } from "../words";
import { PanelSection } from "./PanelSection";

export interface ConflictsSectionProps {
  conflicts: readonly PlanConflict[];
  reported: readonly ReportedConflict[];
  waiting: readonly ProposedSection[];
  onRemove: (section: Section) => void;
  isRemoving: (classNumber: number) => boolean;
}

const dayList = (conflict: Pick<PlanConflict, "days">) => formatDays(conflict.days).replaceAll(" ", ", ");

/** "Mon, 16:00 to 17:20": the days in words (SC-42) and the minutes the two share, which print in mono. */
function when(conflict: PlanConflict): { text: string; times: string[] } {
  const { a, b } = conflict;
  if (a.time === null || b.time === null) return { text: dayList(conflict), times: [] };
  const start = clock(Math.max(timeToMinutes(a.time.start), timeToMinutes(b.time.start)));
  const end = clock(Math.min(timeToMinutes(a.time.end), timeToMinutes(b.time.end)));
  return { text: `${dayList(conflict)}, ${start} to ${end}`, times: [start, end] };
}

/**
 * Conflicts (SC-41, SC-42; spec f): each numbered pair in a sentence with the days in words, a named
 * Remove for each of the two sections, and the waiting proposal that would fix it. Conflicts only
 * the server reports are listed apart, as the server's (BE-05), with no Remove: their times never meet.
 */
export function ConflictsSection({ conflicts, reported, waiting, onRemove, isRemoving }: ConflictsSectionProps) {
  if (conflicts.length === 0 && reported.length === 0) return null;
  return (
    <PanelSection title="Conflicts" count={conflicts.length}>
      {conflicts.map((conflict) => {
        const fix = waiting.find((proposal) => proposal.replaces === conflict.a.classNumber || proposal.replaces === conflict.b.classNumber);
        const overlap = when(conflict);
        // In course order, as the week draws the two halves left to right.
        const pair = [conflict.a, conflict.b].sort((x, y) => x.courseId.localeCompare(y.courseId) || x.classNumber - y.classNumber);
        return (
          <div key={conflict.number} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1 gap-y-1.5">
            <ConflictTag number={conflict.number} className="mr-1.5 mt-px" />
            <p className="text-ui">
              <CodeText text={`${pair.map(sectionName).join(" and ")} overlap on ${overlap.text}.`} codes={overlap.times} />
            </p>
            <div className="col-span-2 flex flex-wrap items-center gap-2 pt-1">
              {pair.map((section) => (
                <Button key={section.classNumber} variant="destructive" size="sm" pending={isRemoving(section.classNumber)} onClick={() => onRemove(section)}>
                  Remove <span className="cx">{sectionName(section)}</span>
                </Button>
              ))}
              {fix !== undefined && (
                <span className="text-small text-muted-foreground">
                  <CodeText text={`or apply P${fix.number}, which moves ${fix.section.courseId}.`} />
                </span>
              )}
            </div>
          </div>
        );
      })}
      {reported.map((conflict) => (
        <p key={conflict.kind === "read" ? conflict.courses.join("|") : conflict.text} className="text-small text-muted-foreground">
          <CodeText
            text={
              conflict.kind === "read"
                ? `The server also reports ${conflict.courses[0]} and ${conflict.courses[1]} overlapping` +
                  `${conflict.days.length === 0 ? "" : ` on ${dayList(conflict)}`}; their posted times never meet, so nothing overlaps on the week.`
                : `The server also reports: ${conflict.text}`
            }
          />
        </p>
      ))}
    </PanelSection>
  );
}
