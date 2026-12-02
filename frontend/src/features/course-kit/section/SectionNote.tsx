import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ConflictTag } from "@/components/common/Counts";
import { routes } from "@/app/routes";
import type { Weekday } from "@/domain/dayPattern";
import type { Section } from "@/domain/section";
import { cn } from "@/lib/cn";
import { formatDays, formatTimeRange } from "@/lib/format";
import type { Clash, ConflictForSection } from "../lib/clash";
import { sectionName } from "../lib/sectionText";

/**
 * The second line under a section row (DESIGN-SPEC m.1, m.2, m.3): one line per fact, a conflict or
 * a clash first, then the reason a Watch is switched off. Each fact is words, a code and a mark,
 * never colour alone.
 */
export function SectionNote({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return (
    <span role="cell" id={id} className={cn("grid gap-0.5 text-dense text-foreground", className)}>
      {children}
    </span>
  );
}

const lineClass = "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5";
const quietLinkClass = cn(
  "underline decoration-1 underline-offset-[3px] [text-decoration-color:color-mix(in_srgb,currentColor_40%,transparent)]",
  "transition-colors duration-fast ui-hover:text-link ui-hover:[text-decoration-color:currentColor]",
  "max-tablet:relative max-tablet:inline-flex max-tablet:min-h-7 max-tablet:items-center max-tablet:after:absolute max-tablet:after:-inset-2 max-tablet:after:content-['']",
);

/**
 * "Mon Wed 14:30–15:50" as one piece that wraps whole. On phones, and wherever the line is narrow
 * (`stacked`), it takes its own line under the words, without the dot.
 */
function When({ section, days, indent, stacked = false }: { section: Section; days: readonly Weekday[]; indent: "mark" | "tag"; stacked?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex gap-2 whitespace-nowrap",
        indent === "mark" ? "max-tablet:basis-full max-tablet:pl-[18px]" : "max-tablet:pl-8",
        stacked && "basis-full pl-[18px]",
      )}
    >
      <span aria-hidden="true" className={cn("text-subtle max-tablet:hidden", stacked && "hidden")}>
        ·
      </span>{" "}
      <span>{formatDays(days)}</span>
      {section.time !== null && (
        <>
          {" "}
          <span className="font-mono text-data tabular">{formatTimeRange(section.time.start, section.time.end)}</span>
        </>
      )}
    </span>
  );
}

function Code({ children }: { children: string }) {
  return <span className="cx whitespace-nowrap text-[0.95em]">{children}</span>;
}

/** The hatched square of the schedule's conflict hatch: a clash that is not in the plan yet. */
function ClashMark() {
  return (
    <i
      aria-hidden="true"
      className="inline-block size-2.5 shrink-0 bg-[repeating-linear-gradient(-45deg,hsl(var(--conflict))_0_1.5px,transparent_1.5px_3.5px)] shadow-[inset_0_0_0_1.5px_hsl(var(--conflict))]"
    />
  );
}

/**
 * "Clashes with ECON 101 LEC 002 · Mon Wed 14:30–15:50", before the section is added. `stacked`
 * puts each meeting time on its own line, for narrow places such as the add dialog.
 */
export function ClashLine({ clashes, stacked = false }: { clashes: readonly Clash[]; stacked?: boolean }) {
  return (
    <span className={lineClass}>
      <ClashMark />
      <span className="font-medium text-destructive">Clashes with</span>
      {clashes.slice(0, 2).map((clash, index) => (
        <span key={clash.other.classNumber} className="contents">
          {index > 0 && <> <span>and</span></>} <Code>{sectionName(clash.other)}</Code>{" "}
          <When section={clash.other} days={clash.days} indent="mark" stacked={stacked} />
        </span>
      ))}
    </span>
  );
}

/** "01 Overlaps MATH 135 TUT 101 · Mon 16:00–17:20 · Fix it in Plan A", for a planned section. */
export function ConflictLine({ conflict, scheduleId, scheduleName }: { conflict: ConflictForSection; scheduleId: number; scheduleName: string }) {
  return (
    <span className={lineClass}>
      <ConflictTag number={conflict.number} className="h-[18px] min-w-6" /> <span className="font-medium text-destructive">Overlaps</span>{" "}
      <Code>{sectionName(conflict.other)}</Code> <When section={conflict.other} days={conflict.days} indent="tag" />{" "}
      <Link to={routes.schedule(scheduleId)} className={cn(quietLinkClass, "ml-2 max-tablet:ml-0 max-tablet:pl-8")}>
        Fix it in {scheduleName}
      </Link>
    </span>
  );
}

/** "Watchlist full: 5 of 5 sections. Stop watching one to watch this.", beside a Watch that is off. */
export function WatchlistFullLine({ slots }: { slots: number }) {
  return (
    <span className={lineClass}>
      <span aria-hidden="true" className="inline-flex items-center gap-0.5">
        {Array.from({ length: slots }, (_, slot) => (
          <i key={slot} className="inline-block h-2.5 w-1.5 bg-current" />
        ))}
      </span>{" "}
      <span>
        Watchlist full: <span className="font-mono tabular">{slots}</span> of <span className="font-mono tabular">{slots}</span> sections. Stop
        watching one to watch this.
      </span>{" "}
      <Link to={routes.watchlist()} className={quietLinkClass}>
        Open watchlist
      </Link>
    </span>
  );
}
