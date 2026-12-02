import { CoursesIcon, ScheduleIcon } from "@/components/common/icons";
import { SeatCount } from "@/components/common/SeatCount";
import { Tag } from "@/components/common/Tag";
import { CodeText } from "@/lib/codeText";
import { formatDays, formatTimeRange } from "@/lib/format";
import { ADVISOR, FEATURES } from "../chapterContent";
import { ASKED, CAPTURE, CS341_TITLE, type PrintedSection, sectionsOfCourse } from "../snapshot";
import { TITLE_1 } from "../typeClasses";
import { CourseRowFigure } from "./CourseRowFigure";

const fullness = (section: PrintedSection) => section.seats.enrolled / section.seats.capacity;

const timeOf = (section: PrintedSection) => (section.time === null ? "" : formatTimeRange(section.time.start, section.time.end));

/**
 * The advisor's answer to the captured question, printed the way the chat prints a reply: a ruled
 * "You" turn, then the reply under a 2px rule, with the lecture table in the section style and the
 * lookups it used underneath (DESIGN-SPEC e, Message). Its numbers are the snapshot's; Features.test.tsx
 * reads the reply back against the snapshot, including the words it prints ("All four", "Friday").
 */
function AdvisorFigure() {
  const sections = sectionsOfCourse("CS 341");
  const lectures = sections.filter((section) => section.type === "LEC");
  const tutorials = sections.filter((section) => section.type === "TUT");
  const leastFull = lectures.reduce((least, section) => (fullness(section) < fullness(least) ? section : least));
  const leastFullWhen = `${formatDays(leastFull.days)} ${timeOf(leastFull)}`;

  return (
    <figure className="lp-chat" aria-label="An example conversation with the advisor">
      <div className="lp-turn">
        <p className="type-label">You</p>
        <p>{ASKED.advisor}</p>
      </div>
      <div className="lp-reply">
        <p className="type-label">Advisor</p>
        <h4 className="text-title-3">
          CS 341, {CS341_TITLE} ({CAPTURE.term})
        </h4>
        <p>All four lecture sections still have room:</p>
        <div role="table" aria-label="CS 341 lecture sections">
          <div role="row" className="lp-chat__row type-label">
            <span role="columnheader">Section</span>
            <span role="columnheader">Class</span>
            <span role="columnheader">Days and time</span>
            <span role="columnheader" className="text-right">
              Seats
            </span>
          </div>
          {lectures.map((section) => (
            <div role="row" key={section.classNumber} className="lp-chat__row">
              <span role="cell">
                <Tag label={section.label} />
              </span>
              <span role="cell" className="font-mono text-data tabular text-muted-foreground">
                {section.classNumber}
              </span>
              <span role="cell" className="lp-chat__when">
                <span>{formatDays(section.days)}</span>
                <span className="font-mono tabular">{timeOf(section)}</span>
              </span>
              <span role="cell" className="text-right">
                <SeatCount enrolled={section.seats.enrolled} capacity={section.seats.capacity} status={section.seats.status} />
              </span>
            </div>
          ))}
        </div>
        <p>
          <CodeText
            text={`${leastFull.label} (${leastFullWhen}) is the least full. Each lecture also needs one of the ${tutorials.length} Friday tutorials. Instructors and rooms have not been posted yet, so every section shows TBA.`}
            codes={[leastFull.label, timeOf(leastFull)]}
          />
        </p>
        <ul className="lp-tools" aria-label="What the advisor looked up">
          <li>
            <CoursesIcon size={16} />
            <span>
              Looked up <span className="cx">CS 341</span> in the catalogue
            </span>
          </li>
          <li>
            <ScheduleIcon size={16} />
            <span>
              Listed {CAPTURE.term} sections · {sections.length} found
            </span>
          </li>
        </ul>
      </div>
    </figure>
  );
}

/** One course, one row (DESIGN-SPEC f): CS 479's row with its printed key, then the advisor reading the same rows. */
export function Features() {
  return (
    <section id="features" className="lp-features" aria-labelledby="lp-features-title">
      <div className="lp-features__open">
        <h2 id="lp-features-title" className="type-display text-display-l">
          {FEATURES.title}
        </h2>
        <p className="text-body text-muted-foreground">{FEATURES.intro}</p>
      </div>
      <CourseRowFigure />
      <div className="lp-ask">
        <div className="lp-ask__text">
          <h3 className={TITLE_1}>{ADVISOR.title}</h3>
          <p>{ADVISOR.body}</p>
          <p className="text-muted-foreground">{ADVISOR.note}</p>
        </div>
        <AdvisorFigure />
      </div>
    </section>
  );
}
