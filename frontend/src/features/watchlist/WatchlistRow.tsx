import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { RemoveIcon } from "@/components/common/icons";
import { SeatCount } from "@/components/common/SeatCount";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import type { WatchlistItem } from "@/domain/watchlist";
import { CourseCodeLink, MeetingTime, SectionTypeBadge, sectionName } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { CodeText } from "@/lib/codeText";
import { formatClock, formatCount } from "@/lib/format";
import { AlertCell } from "./AlertCell";
import { notInTerm, ROW_CHECKING, ROW_SAVED, seatOpenedLine } from "./copy";
import { alertControlFor, emailedWhen } from "./lib/alertControl";
import type { SeatsSource } from "./lib/liveSeats";
import { placeAndPerson } from "./lib/placeAndPerson";
import { area, rowClass } from "./rowLayout";
import type { PendingEdit } from "./useWatchlistEdits";

/** The remove button's id, so focus can move to the next row's when one row leaves. */
export const removeButtonId = (itemId: number) => `watchlist-remove-${itemId}`;

interface WatchlistRowProps {
  item: WatchlistItem;
  termLabel: string;
  /** When the list was read, so an alert email from today prints its time and an older one its day. */
  asOf: Date;
  /** Where the seat numbers come from: UW's live answer and its time, or the stored copy (WL-20). */
  seatsFrom: SeatsSource;
  pending: PendingEdit | undefined;
  onToggleAlert: (enabled: boolean) => void;
  onRemove: () => void;
}

/** The second line: when and where it meets, or, once its alert has emailed and it has room, what to do. */
function SecondLine({ item, termLabel, asOf }: Pick<WatchlistRowProps, "item" | "termLabel" | "asOf">) {
  const { section } = item;
  const control = alertControlFor(item);
  if (control.kind === "opened") {
    const when = control.at === null ? null : emailedWhen(control.at, asOf);
    const classNumber = String(section.classNumber);
    return (
      <CodeText
        text={seatOpenedLine(when === null ? null : `${when.preposition} ${when.text}`, classNumber)}
        codes={when?.preposition === "at" ? [classNumber, when.text] : [classNumber]}
      />
    );
  }
  if (section.code === null) return notInTerm(termLabel);
  return (
    <>
      {/* A 12px line: the time is 12px in it too (watchlist.html `.small .num`, DESIGN-SPEC `.line12`). */}
      <MeetingTime section={section} size="small" className="gap-x-1" /> · {placeAndPerson(section)}
    </>
  );
}

/** Under the status: when UW gave the numbers, that they are still on their way, or that they are the stored copy. */
function SeatsAge({ source, known }: { source: SeatsSource; known: boolean }) {
  switch (source.kind) {
    case "live":
      return (
        <span className="text-small text-subtle">
          at{" "}
          <time dateTime={source.at.toISOString()} className="font-mono tabular">
            {formatClock(source.at)}
          </time>
        </span>
      );
    case "checking":
      return <span className="text-small text-subtle">{ROW_CHECKING}</span>;
    case "saved":
      // A row with no count already says Unknown; "saved" would describe nothing.
      return known ? <span className="text-small text-subtle">{ROW_SAVED}</span> : null;
  }
}

/**
 * One watched section (WL-09 to WL-11, WL-16, WL-23; watchlist.html `.wlx`): the course code over
 * its section's tag, the title and when it meets, the seats (largest, with the open count), the
 * status with the time UW gave the numbers, the alert, and remove. The code and the title open the course
 * page in the same tab.
 */
export function WatchlistRow({ item, termLabel, asOf, seatsFrom, pending, onToggleAlert, onRemove }: WatchlistRowProps) {
  const { section, courseTitle } = item;
  const { seats } = section;
  const name = sectionName(section);
  const control = alertControlFor(item);
  const opened = control.kind === "opened";

  return (
    <div
      role="row"
      className={cn(
        "group items-center border-b border-border py-2.5 transition-colors duration-fast",
        rowClass.item,
        opened ? "wl-row--opened bg-success-tint" : "ui-hover:bg-muted",
      )}
    >
      <span
        role="cell"
        className={cn("grid justify-items-start gap-1.5 self-start pt-0.5 max-tablet:flex max-tablet:items-center max-tablet:gap-2.5", area.id)}
      >
        <CourseCodeLink courseId={section.courseId} className="group-ui-hover:text-link max-tablet:text-ui" />
        {section.code === null ? (
          <span className="font-mono text-small text-muted-foreground tabular">Class {section.classNumber}</span>
        ) : (
          <SectionTypeBadge section={section} />
        )}
      </span>

      <span role="cell" className={cn("grid min-w-0 gap-0.5 max-tablet:pt-0.5", area.title)}>
        {courseTitle !== null && (
          <Link
            to={routes.course(section.courseId)}
            className="font-medium transition-colors duration-fast ui-hover:text-link 2xl:truncate"
          >
            {courseTitle}
          </Link>
        )}
        <span className="text-small text-muted-foreground 2xl:truncate">
          <SecondLine item={item} termLabel={termLabel} asOf={asOf} />
        </span>
      </span>

      {/* One live region for both branches, so a change between N/A and a count is read out too. */}
      <span role="cell" aria-live="polite" className={cn("grid justify-items-end gap-[3px]", area.seats)}>
        {seats.status === "unknown" ? (
          <span className="wl-count">
            <span className="font-mono text-[1.25rem] leading-6 text-subtle">N/A</span>
          </span>
        ) : (
          <SeatCount
            enrolled={seats.enrolled}
            capacity={seats.capacity}
            status={seats.status}
            size="large"
            className="wl-count"
          />
        )}
        {seats.status !== "unknown" && seats.status !== "full" && (
          <span className="whitespace-nowrap text-small text-muted-foreground">
            <span className="font-mono tabular">{formatCount(seats.open)}</span> open
          </span>
        )}
      </span>

      <span
        role="cell"
        className={cn("grid justify-items-start gap-[3px] max-tablet:justify-items-end max-tablet:pt-0.5 max-tablet:text-right", area.status)}
      >
        <StatusBadge tone={seats.status}>{seats.status === "unknown" ? "Unknown" : undefined}</StatusBadge>
        <SeatsAge source={seatsFrom} known={seats.status !== "unknown"} />
      </span>

      <AlertCell control={control} name={name} pending={pending} asOf={asOf} onToggle={onToggleAlert} />

      <span role="cell" className={cn("justify-self-end max-tablet:self-center", area.remove)}>
        <Button
          id={removeButtonId(item.id)}
          variant="ghost"
          size="icon-sm"
          aria-label={`Stop watching ${name}`}
          disabled={pending !== undefined}
          onClick={onRemove}
          className="max-tablet:-mr-2.5"
        >
          <RemoveIcon />
        </Button>
      </span>
    </div>
  );
}
