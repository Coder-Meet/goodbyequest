import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { fieldClass } from "../courseField";
import { HERO } from "../content";
import { CAPTURE, PLAN_NAME, planAfterSwap, type PrintedSection } from "../snapshot";
import { clock, dayName, hoursFrom, type Meeting, meetingLabel, meetingsOf, SEAT_WORD, seatPhrase, timeRange, WEEKDAYS, withoutTime } from "../week";

/** The hero's week starts at 08:00, so the headline can be printed in its empty morning. */
const FROM_HOUR = 8;
const GUTTER_HOURS = Array.from({ length: 10 }, (_, index) => FROM_HOUR + index);

/** On load the blocks settle after 240ms, 40ms apart, over 240ms at most; the shelf comes last (DESIGN-SPEC h). */
const SETTLE_AFTER = 240;
const SETTLE_SPAN = 240;
const settleDelay = (order: number) => `${SETTLE_AFTER + Math.min(order * 40, SETTLE_SPAN)}ms`;
const SHELF_DELAY = `${SETTLE_AFTER + SETTLE_SPAN}ms`;

/** Blocks shorter than this have room for their code alone on a phone (DESIGN-SPEC e, Course block). */
const BRIEF_MINUTES = 70;

/**
 * Plan A after the swap, as a real week (DESIGN-SPEC f, Landing). Each block is a link into the
 * schedule; pointing at it or focusing it pays out its time and class number in a card under it.
 * A block's name is its full sentence (DESIGN-SPEC j), written out for assistive tech; the printed
 * fragments ("68/68") are hidden from it, so the name says each thing once (WCAG 2.5.3).
 */
export function HeroWeek({ captionId }: { captionId: string }) {
  const plan = planAfterSwap();
  // Day then time: the order the blocks are read and tabbed through, and the order they settle in.
  const meetings = meetingsOf(plan).sort((a, b) => a.day - b.day || a.start - b.start);

  return (
    <div className="lp-week" role="group" aria-label={`${PLAN_NAME}, an example ${CAPTURE.term} week`} aria-describedby={captionId}>
      <div className="lp-week__head" aria-hidden="true">
        <span />
        {WEEKDAYS.map((day) => (
          <span key={day} className="type-label">
            {dayName(day)}
          </span>
        ))}
      </div>
      <div className="lp-week__body">
        <div className="lp-week__lines" aria-hidden="true" />
        <div className="lp-week__gutter" aria-hidden="true">
          {GUTTER_HOURS.map((hour, index) => (
            <span key={hour} style={{ top: `calc(${index} * var(--lp-hh) + 4px)` }}>
              {clock(hour * 60)}
            </span>
          ))}
        </div>
        {WEEKDAYS.map((day) => (
          <div key={day} className="lp-week__col">
            {meetings.map(
              (meeting, order) => meeting.day === day && <HeroBlock key={meeting.section.classNumber} meeting={meeting} order={order} />,
            )}
          </div>
        ))}
      </div>
      <div className="lp-shelf">
        <span className="type-label lp-shelf__label">{HERO.shelfLabel}</span>
        {withoutTime(plan).map((section) => (
          <ShelfBlock key={section.classNumber} section={section} />
        ))}
      </div>
    </div>
  );
}

function StatusLine({ section }: { section: PrintedSection }) {
  const { status } = section.seats;
  if (status === "open") return null;
  return (
    <span className="lp-hblk__status" aria-hidden="true">
      <i data-status={status} />
      {SEAT_WORD[status]}
    </span>
  );
}

function Seats({ section }: { section: PrintedSection }) {
  return (
    <span className="lp-hblk__seats" aria-hidden="true">
      {section.seats.enrolled}
      <span>/{section.seats.capacity}</span>
    </span>
  );
}

function HeroBlock({ meeting, order }: { meeting: Meeting; order: number }) {
  const { section, start, end } = meeting;
  return (
    <Link
      to={routes.schedule()}
      data-type={section.type}
      data-brief={end - start < BRIEF_MINUTES || undefined}
      className={`lp-hblk ${fieldClass(section)}`}
      style={{
        top: `calc(${hoursFrom(start, FROM_HOUR)} * var(--lp-hh) + 2px)`,
        height: `calc(${(end - start) / 60} * var(--lp-hh) - 3px)`,
        animationDelay: settleDelay(order),
      }}
    >
      <span className="sr-only">{meetingLabel(meeting)}</span>
      <span className="lp-hblk__code" aria-hidden="true">
        {section.courseId}
      </span>
      <span className="lp-hblk__row">
        <span className="lp-hblk__label" aria-hidden="true">
          {section.label}
        </span>
        <Seats section={section} />
      </span>
      <StatusLine section={section} />
      <span className="lp-hblk__more" aria-hidden="true">
        <span className="font-mono tabular">{timeRange(start, end)}</span>
        <span>
          class <b className="font-mono tabular">{section.classNumber}</b>
        </span>
      </span>
    </Link>
  );
}

/** An online section with no meeting time sits on the shelf, never in a made-up slot. */
function ShelfBlock({ section }: { section: PrintedSection }) {
  // snapshot.test.ts holds that a captured section has no time exactly when it is online.
  const where = "Online";
  return (
    <Link to={routes.schedule()} className={`lp-hblk lp-hblk--shelf ${fieldClass(section)}`} style={{ animationDelay: SHELF_DELAY }}>
      <span className="sr-only">{`${section.courseId} ${section.label}, ${where}, no set time, ${seatPhrase(section)}`}</span>
      <span className="lp-hblk__code" aria-hidden="true">
        {section.courseId}
      </span>
      <Seats section={section} />
      <span className="lp-hblk__where" aria-hidden="true">
        <span className="font-mono">{section.label}</span> · {where}
      </span>
      <StatusLine section={section} />
    </Link>
  );
}
