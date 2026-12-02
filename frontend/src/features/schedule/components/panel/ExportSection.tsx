import { useState } from "react";
import { ChevronDownIcon, ChevronUpIcon, ExportIcon } from "@/components/common/icons";
import { DisabledReason } from "@/components/common/DisabledReason";
import { ExternalLink } from "@/components/common/Links";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { links } from "@/content/links";
import type { ScheduleEntry } from "@/domain/schedule";
import { sectionName, sortSections } from "@/features/course-kit";
import { CodeText } from "@/lib/codeText";
import { plural } from "@/lib/format";
import { notify } from "@/lib/notify";
import { buildIcs, exportableSections, icsFileName } from "../../lib/ics";
import { listNames } from "../../lib/listNames";
import type { ClassSpan } from "../../lib/term";
import { monthDay } from "../../lib/calendar";
import { PanelSection } from "./PanelSection";

/** Long enough for any browser to have started reading the file. */
const REVOKE_AFTER_MS = 60_000;

/** Hands the browser a file to save. */
function download(name: string, contents: string, type: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  // Some Safari and Firefox versions start the download after click() returns; revoking at once cancels it.
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

export interface ExportSectionProps {
  scheduleId: number;
  scheduleName: string;
  entries: readonly ScheduleEntry[];
  span: ClassSpan | null;
}

/**
 * Export (SC-47, SC-53; spec m.5 `?state=export`): a calendar file with one weekly event per timed
 * section, the class numbers to paste into Quest, and what each leaves out. Disabled, with the
 * reason beside it, when there is nothing to export.
 */
export function ExportSection({ scheduleId, scheduleName, entries, span }: ExportSectionProps) {
  const [open, setOpen] = useState(false);
  const timed = exportableSections(entries, span);
  const untimed = entries.filter((entry) => !timed.includes(entry)).map((entry) => entry.section);
  // Course by course, each in UW's order: the order a student enrols them in on Quest.
  const classNumbers = sortSections(entries.map((entry) => entry.section))
    .sort((a, b) => a.courseId.localeCompare(b.courseId))
    .map((section) => String(section.classNumber));
  const weeks = span === null || !span.posted ? "" : `, weekly from ${monthDay(span.start)} to ${monthDay(span.end)}`;
  const one = untimed.length === 1;
  const leftOut =
    untimed.length === 0
      ? null
      : `${listNames(untimed.map(sectionName))} ${one ? "has" : "have"} no set time, so ${one ? "it isn’t" : "they aren’t"} in the calendar file. ` +
        `${one ? "It is" : "They are"} in the class numbers.`;
  const calendarWords =
    timed.length === 0
      ? "No section has a set time yet, so there is nothing for a calendar."
      : `For Google Calendar, Apple Calendar or Outlook. One event per section${weeks}: ${plural(timed.length, "section")}.`;

  const exportCalendar = () => {
    const name = icsFileName(scheduleName);
    download(name, buildIcs({ scheduleId, scheduleName, sections: timed, span, now: new Date() }), "text/calendar;charset=utf-8");
    notify.success(`Downloaded ${name}`);
  };

  const copyNumbers = async () => {
    const list = classNumbers.join(", ");
    try {
      await navigator.clipboard.writeText(list);
      notify.success(`Copied ${plural(classNumbers.length, "class number")} for Quest`);
    } catch {
      // The menu has closed by now, so the numbers go in the error, which stays until it is dismissed.
      notify.error(`Couldn’t copy the class numbers. Here they are to copy by hand: ${list}.`, { codes: classNumbers });
    }
  };

  // "Export Plan A", as designed; a long name gives way to an ellipsis inside the button and is
  // whole in the button's accessible name, its tooltip and the menu's label (rehearsal, 2026-11-27).
  const trigger = (
    <Button variant="secondary" className="w-full min-w-0" title={`Export ${scheduleName}`}>
      <ExportIcon size={16} />
      <span className="min-w-0 truncate">Export {scheduleName}</span>
      {open ? <ChevronUpIcon size={16} /> : <ChevronDownIcon size={16} />}
    </Button>
  );

  return (
    <PanelSection
      title="Export"
      aside={
        <ExternalLink href={links.quest} className="text-small">
          Open Quest
        </ExternalLink>
      }
    >
      {entries.length === 0 ? (
        <DisabledReason reason="No courses to export" className="grid justify-items-start">
          <Button variant="secondary" disabled>
            <ExportIcon size={16} />
            Export to calendar (.ics)
          </Button>
        </DisabledReason>
      ) : (
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-[var(--radix-dropdown-menu-trigger-width)] max-w-none">
            <DropdownMenuLabel className="[overflow-wrap:anywhere]">Export {scheduleName}</DropdownMenuLabel>
            <DropdownMenuItem className="grid min-h-14 gap-0.5 py-2.5" disabled={timed.length === 0} onSelect={exportCalendar}>
              <span className="font-medium">Calendar file (.ics)</span>
              <span className="text-small text-muted-foreground">
                {calendarWords}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem className="grid min-h-14 gap-0.5 py-2.5" onSelect={() => void copyNumbers()}>
              <span className="font-medium">Copy class numbers for Quest</span>
              <span className="text-small text-muted-foreground [overflow-wrap:anywhere]">
                The {classNumbers.length} in {scheduleName}: <span className="font-mono">{classNumbers.join(", ")}</span>
              </span>
            </DropdownMenuItem>
            {leftOut !== null && (
              <p className="mt-1 border-t border-border px-3.5 pb-1 pt-2 text-small text-muted-foreground [&_.cx]:text-small">
                <CodeText text={leftOut} />
              </p>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {/* Said once: in the menu's foot while it is open, under the button while it is closed. */}
      {leftOut !== null && !open && (
        <p className="text-small text-muted-foreground [&_.cx]:text-small">
          <CodeText text={leftOut} />
        </p>
      )}
    </PanelSection>
  );
}
