import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { routes } from "@/app/routes";
import { AddIcon, BellIcon } from "@/components/common/icons";
import { SeatCount } from "@/components/common/SeatCount";
import { ShowMore } from "@/components/common/ShowMore";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Tag } from "@/components/common/Tag";
import { Button } from "@/components/ui/button";
import { ratingLevel, type RatingLevel } from "@/domain/ratings";
import { formatDays, formatTimeRange } from "@/lib/format";
import { FEATURES } from "../chapterContent";
import { fieldClass } from "../courseField";
import { CAPTURE, CS479, PLAN_NAME, planBeforeSwap, type PrintedSection, sectionsOfCourse } from "../snapshot";
import { meetingPattern, seatSummary } from "../courseRow";
import { sectionName } from "../week";

/** The words that say where a rating sits (DESIGN-SPEC e, Course row: "a word for what each number means"). */
const RATING_WORDS: Readonly<Record<"liked" | "easy" | "useful", Readonly<Record<RatingLevel, string>>>> = {
  liked: { good: "well liked", middling: "mixed", poor: "not well liked" },
  easy: { good: "easy", middling: "manageable", poor: "on the hard side" },
  useful: { good: "very useful", middling: "useful", poor: "less useful" },
};

const RATING_NAMES = { liked: "Liked", easy: "Easy", useful: "Useful" } as const;
type RatingKind = keyof typeof RATING_NAMES;
const RATING_KINDS: readonly RatingKind[] = ["liked", "easy", "useful"];

/** Shown while the row is folded: two sections, as Courses folds a row. */
const FOLDED = 2;

function Rating({ kind }: { kind: RatingKind }) {
  const value = CS479.ratings[kind];
  const level = ratingLevel(value);
  const word = level === null ? "no ratings yet" : RATING_WORDS[kind][level];
  return (
    <span className="lp-crow__rating" title={`${RATING_NAMES[kind]} ${value} of 5 · ${word}`}>
      <span className="sr-only">{RATING_NAMES[kind]} </span>
      {value.toFixed(1)}
      <span className="sr-only">, {word}</span>
    </span>
  );
}

/** The day and time cell: "Mon Wed 10:00–11:20". */
function When({ section }: { section: PrintedSection }) {
  if (section.time === null) return <span className="text-muted-foreground">Online</span>;
  return (
    <>
      <span>{formatDays(section.days)}</span>
      <span className="font-mono text-data tabular">{formatTimeRange(section.time.start, section.time.end)}</span>
    </>
  );
}

/**
 * The row's controls, as Courses prints them. Each one needs an account and the section's own page,
 * so here it is a link there: to the course page to watch or add a section (a visitor signs in on the
 * way), and to Plan A's week to remove one, the week the hero's blocks open too.
 */
function SectionActions({ section, planned }: { section: PrintedSection; planned: boolean }) {
  const name = sectionName(section);
  const coursePage = routes.course(section.courseId);
  return (
    <span className="lp-sec__act">
      {section.seats.status === "full" && (
        <Button asChild variant="secondary" size="sm">
          <Link to={coursePage} aria-label={`Watch ${name}`}>
            <BellIcon size={16} />
            Watch
          </Link>
        </Button>
      )}
      {planned ? (
        <>
          <span className="lp-inplan">
            <i className={fieldClass(section)} aria-hidden="true" />
            In {PLAN_NAME}
          </span>
          {/* Quiet, and red on hover like every Remove (DESIGN-SPEC e). */}
          <Button asChild variant="link" className="ui-hover:text-destructive ui-active:text-destructive">
            <Link to={routes.schedule()} aria-label={`Remove ${name} from ${PLAN_NAME}`}>
              Remove
            </Link>
          </Button>
        </>
      ) : (
        <Button asChild variant="secondary" size="sm">
          <Link to={coursePage} aria-label={`Add ${name} to a schedule`}>
            <AddIcon size={16} />
            Schedule
          </Link>
        </Button>
      )}
    </span>
  );
}

function SectionRow({ section, planned, hidden }: { section: PrintedSection; planned: boolean; hidden: boolean }) {
  return (
    <div role="row" className="lp-sec" hidden={hidden}>
      <span role="cell" className="lp-sec__tag">
        {planned && <span className={`lp-sec__edge ${fieldClass(section)}`} aria-hidden="true" />}
        <Tag label={section.label} />
      </span>
      <span role="cell" className="lp-sec__class font-mono text-data tabular text-muted-foreground">
        {section.classNumber}
      </span>
      <span role="cell" className="lp-sec__when">
        <When section={section} />
      </span>
      <span role="cell" className="lp-sec__where text-dense text-subtle">
        Not posted
      </span>
      <span role="cell" className="lp-sec__seats">
        <SeatCount enrolled={section.seats.enrolled} capacity={section.seats.capacity} status={section.seats.status} />
      </span>
      <span role="cell" className="lp-sec__status">
        <StatusBadge tone={section.seats.status} />
      </span>
      <span role="cell" className="lp-sec__act-cell">
        <SectionActions section={section} planned={planned} />
      </span>
    </div>
  );
}

/** A key note: what one column is for, tied to it by a 1px ink rule with a 5px end mark. */
function Key({ column, name, note }: { column: string; name: string; note: string }) {
  return (
    <div className={`lp-key lp-key--${column}`}>
      <b>{name}</b>
      <span>{note}</span>
    </div>
  );
}

/**
 * CS 479's real row, as the Courses page prints it, opened, with a printed key above and below its
 * columns (DESIGN-SPEC f, "One course, one row"). Under 1100px the key becomes a list under the row.
 * The list is what assistive tech reads at every width; the positioned notes are its picture.
 */
export function CourseRowFigure() {
  const tableId = useId();
  const [expanded, setExpanded] = useState(true);
  const sections = sectionsOfCourse("CS 479");
  const summary = seatSummary(sections);
  const inPlan = new Set(planBeforeSwap().map((section) => section.classNumber));
  const keys = [...FEATURES.keysAbove, ...FEATURES.keysBelow];

  return (
    <div className="lp-keyed">
      <div className="lp-keyed__top" aria-hidden="true">
        {FEATURES.keysAbove.map((key) => (
          <Key key={key.name} {...key} />
        ))}
      </div>
      <div className="lp-keyed__obj">
        <div className="lp-clist__head type-label" aria-hidden="true">
          <span>Code</span>
          <span>Course</span>
          <span className="text-right">Liked</span>
          <span className="text-right">Easy</span>
          <span className="text-right">Useful</span>
          <span className="text-right">Reviews</span>
          <span>Sections · {CAPTURE.term}</span>
        </div>
        <article className="lp-course" aria-label={`${CS479.courseId} ${CS479.title}`}>
          <span className={`lp-course__edge ${fieldClass(CS479)}`} aria-hidden="true" />
          <div className="lp-crow">
            <span className="lp-crow__code font-mono text-data">{CS479.courseId}</span>
            <Link to={routes.course(CS479.courseId)} className="lp-crow__title hit-44">
              <b>{CS479.title}</b>
              <span className="lp-crow__desc">{CS479.description}</span>
              <span className="lp-crow__meets">{meetingPattern(sections)}</span>
            </Link>
            <span className="lp-crow__m" aria-hidden="true">
              {RATING_KINDS.map((kind) => (
                <span key={kind}>
                  {RATING_NAMES[kind].charAt(0)} <b>{CS479.ratings[kind].toFixed(1)}</b>
                </span>
              ))}
            </span>
            {RATING_KINDS.map((kind) => (
              <Rating key={kind} kind={kind} />
            ))}
            <span className="lp-crow__reviews">
              {CS479.reviews}
              <span className="sr-only"> reviews</span>
            </span>
            <span className="lp-crow__secs">
              <span className="lp-crow__summary">
                <StatusBadge tone={summary.status} />
                <span className="text-muted-foreground">{summary.words}</span>
              </span>
              <ShowMore
                expanded={expanded}
                onExpandedChange={setExpanded}
                total={sections.length}
                collapsedCount={FOLDED}
                controls={tableId}
              />
            </span>
          </div>
          <div id={tableId} role="table" aria-label={`${CS479.courseId} sections`} className="lp-secs">
            <div role="row" className="lp-secs__head type-label">
              <span role="columnheader">Section</span>
              <span role="columnheader">Class</span>
              <span role="columnheader">Days and time</span>
              <span role="columnheader">Room, instructor</span>
              <span role="columnheader" className="text-right">
                Seats
              </span>
              <span role="columnheader">Status</span>
              <span role="columnheader" className="sr-only">
                Actions
              </span>
            </div>
            {sections.map((section, index) => (
              <SectionRow
                key={section.classNumber}
                section={section}
                planned={inPlan.has(section.classNumber)}
                hidden={!expanded && index >= FOLDED}
              />
            ))}
          </div>
          <p className="lp-secs__note text-small text-muted-foreground">Rooms and instructors are not posted yet.</p>
        </article>
      </div>
      <div className="lp-keyed__bottom" aria-hidden="true">
        {FEATURES.keysBelow.map((key) => (
          <Key key={key.name} {...key} />
        ))}
      </div>
      <dl className="lp-keyed__list">
        {keys.map((key) => (
          <div key={key.name}>
            <dt>{key.name}</dt>
            <dd>{key.note}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

