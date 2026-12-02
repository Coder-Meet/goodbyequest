import type { Section } from "@/domain/section";
import { cn } from "@/lib/cn";
import { formatDays, formatTimeRange } from "@/lib/format";

export interface MeetingTimeProps {
  section: Pick<Section, "days" | "time" | "meeting">;
  /**
   * The size of the line it sits in. `data` (the default) is the 13px data size of a section row;
   * `small` is for a 12px line, where the time and the "TBA" notes are 12px too (DESIGN-SPEC `.line12`;
   * the prototypes' `.small .num` inherits the line's size), as in the watchlist row's second line.
   */
  size?: "data" | "small";
  className?: string;
}

const NOTE_SIZE = { data: "text-dense", small: "text-small" } as const;
const TIME_SIZE = { data: "text-data", small: "text-small" } as const;

/**
 * When a section meets, as a student reads it (DESIGN-SPEC d.1): days as words and the time in mono
 * with an en dash ("Tue Thu 10:00–11:20"). Days without a posted time say "time TBA", an online
 * section with no meeting says "Online", and a section with nothing posted says so; never a guessed
 * slot or "null–null". Thursday arrives as Th or R; the data layer has already read both.
 */
export function MeetingTime({ section, size = "data", className }: MeetingTimeProps) {
  const base = cn("inline-flex flex-wrap items-baseline gap-x-2", className);
  switch (section.meeting) {
    case "scheduled":
    case "daysOnly":
      return (
        <span className={base}>
          <span className="whitespace-nowrap">{formatDays(section.days)}</span>{" "}
          {section.time === null ? (
            <span className={cn("whitespace-nowrap text-subtle", NOTE_SIZE[size])}>time TBA</span>
          ) : (
            <span className={cn("whitespace-nowrap font-mono tabular", TIME_SIZE[size])}>
              {formatTimeRange(section.time.start, section.time.end)}
            </span>
          )}
        </span>
      );
    case "online":
      return <span className={cn(base, "text-muted-foreground")}>Online</span>;
    case "unscheduled":
      return <span className={cn(base, "text-subtle", NOTE_SIZE[size])}>No meeting time posted</span>;
  }
}
