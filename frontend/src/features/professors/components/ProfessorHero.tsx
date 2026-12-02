import { Fragment, useState } from "react";
import { type Term, useCoursesTaughtBy, useSectionsOfCourses } from "@/api";
import type { Professor } from "@/domain/professor";
import { plural } from "@/lib/format";
import { PLACEHOLDER_NOTE, type Who } from "../lib/copy";
import { type Headline, headlines } from "../lib/summary";
import { sectionsTaughtBy } from "../lib/teaching";

/** The photo, when UW Flow has one (PR-04). A link that no longer loads takes the photo away, not the page. */
function ProfessorPhoto({ url, name }: { url: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={url}
      alt={`Photo of ${name}`}
      width={72}
      height={72}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="pf-photo"
    />
  );
}

/** One source's figure, large, with what it is and how many ratings are behind it; or a sentence when it has none. */
function HeadlineFigure({ headline }: { headline: Headline }) {
  if (headline.kind === "none") {
    return (
      <li data-none="">
        <span className="pf-score__k">{headline.source}</span>
        <span className="text-small text-muted-foreground">{headline.sentence}</span>
      </li>
    );
  }
  return (
    <li>
      <span className="pf-score__n">{headline.text}</span>
      <span className="pf-score__k">{headline.label}</span>
      <span className="text-small text-muted-foreground tabular">
        {headline.count !== null && `${plural(headline.count, "rating")} · `}out of 5
      </span>
    </li>
  );
}

/**
 * "Teaching in Winter 2027" with the term's sections that name the professor, read from the sections
 * of the courses they have UW Flow reviews for. Only the courses whose term sections list the
 * professor are asked for (one search finds them first), so a long teaching history never turns into
 * a request per course, each of which may reach UW's API. Left out while nothing is found:
 * instructors for a new term are usually not posted, and the page never claims what it does not know.
 */
function TeachingFact({ professor, term }: { professor: Professor; term: Term }) {
  const listed = useCoursesTaughtBy(professor.name, term.code, { enabled: !professor.isPlaceholder });
  const reviewed = new Set(professor.courses.map((course) => course.id));
  const results = useSectionsOfCourses(
    (listed.data ?? []).filter((courseId) => reviewed.has(courseId)),
    term.code,
  );
  const taught = sectionsTaughtBy(
    professor.name,
    results.flatMap((result) => result.data ?? []),
  );
  if (professor.isPlaceholder || taught.length === 0) return null;
  return (
    <div>
      <dt>Teaching in {term.label}</dt>
      <dd>
        {taught.map((section, index) => (
          <Fragment key={section.classNumber}>
            {index > 0 && ", "}
            <span className="cx">
              {section.courseId} {section.label}
            </span>
          </Fragment>
        ))}
      </dd>
    </div>
  );
}

interface ProfessorHeroProps {
  professor: Professor;
  who: Who;
  term: Term;
}

/**
 * The page's header (PR-04; DESIGN-SPEC f, Professor): the name at display size with its department,
 * two facts, and one figure per source printed large. On phones the figures come before the facts.
 */
export function ProfessorHero({ professor, who, term }: ProfessorHeroProps) {
  return (
    <div className="pf-hero">
      <div className="pf-hero__txt">
        {professor.pictureUrl !== null && <ProfessorPhoto url={professor.pictureUrl} name={who.heading} />}
        <h1 className="pf-hero__h">
          {/* "Professor Unnamed professor" would say it twice; the note under the heading says what the entry is. */}
          {!who.isPlaceholder && (
            <>
              <span className="text-small font-medium text-muted-foreground">Professor</span>{" "}
            </>
          )}
          <span className="pf-hero__name">{who.heading}</span>
        </h1>
        {who.isPlaceholder ? (
          <p className="pf-hero__dept max-w-[60ch] text-muted-foreground">{PLACEHOLDER_NOTE}</p>
        ) : (
          professor.department !== null && (
            <p className="pf-hero__dept">
              {professor.department} <span className="text-small text-subtle">· department from RateMyProfessors</span>
            </p>
          )
        )}
        {/* Both facts come from the courses: with none, there is nothing to state. */}
        {professor.courses.length > 0 && (
          <dl className="pf-facts">
            <div>
              <dt>Courses on UW Flow</dt>
              <dd>
                {professor.courses.map((course, index) => (
                  <Fragment key={course.id}>
                    {index > 0 && ", "}
                    <span className="cx">{course.id}</span>
                  </Fragment>
                ))}
              </dd>
            </div>
            <TeachingFact professor={professor} term={term} />
          </dl>
        )}
      </div>
      <ul aria-label="Ratings at a glance" className="pf-score">
        {headlines(professor).map((headline) => (
          <HeadlineFigure key={headline.source} headline={headline} />
        ))}
      </ul>
    </div>
  );
}
