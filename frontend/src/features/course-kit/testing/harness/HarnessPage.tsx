import { useState } from "react";
import type { Term } from "@/api";
import { normalizeLiveSeats } from "@/domain/course";
import type { Section } from "@/domain/section";
import { CourseMiniCard } from "../../course/CourseMiniCard";
import { PlanPreferencesProvider } from "../../plan/useActivePlan";
import { RatingBadge } from "../../rating/RatingBadge";
import { RatingBar } from "../../rating/RatingBar";
import { SeatBadge } from "../../section/SeatBadge";
import { SectionList } from "../../section/SectionList";
import cs341Seats from "../fixtures/course-cs-341-seats.json";
import { live, numericCs341, section } from "../sections";

const WINTER_2027: Term = { code: "1271", label: "Winter 2027", isDefault: true };

/** Plan A is the schedule the design draws every row against. */
const planA = { activeScheduleId: () => 412 };

interface CourseHead {
  code: string;
  title: string;
  sections: Section[];
  /** Courses shows two rows of a long list until it is opened (CO-28). */
  collapsed?: boolean;
}

const COURSES: CourseHead[] = [
  { code: "MATH 135", title: "Algebra for Honours Mathematics", sections: live.math135, collapsed: true },
  { code: "ECON 101", title: "Introduction to Microeconomics", sections: live.econ101, collapsed: true },
  { code: "CS 341", title: "Algorithms", sections: live.cs341 },
  { code: "HEALTH 105", title: "Mental Health Literacy", sections: live.health105 },
  { code: "BET 210", title: "Business Technology and Infrastructure", sections: live.bet210 },
  { code: "CS 479", title: "Neural Networks", sections: live.cs479 },
];

/**
 * A test page for the kit, outside the app: its pieces as Courses and the course page will place
 * them, against the demo backend's Plan A and watchlist (the same data the design draws). The course
 * heads are plain stand-ins; the course row itself belongs to the Courses page.
 */
export function HarnessPage({ state }: { state: string | null }) {
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>({});
  const liveSeats = normalizeLiveSeats({ ...cs341Seats, source: "live" });
  const courses = state === "numeric" ? [{ code: "CS 341", title: "Algorithms (before the repair)", sections: numericCs341 }] : COURSES;

  return (
    <PlanPreferencesProvider value={planA}>
      <div className="min-h-dvh bg-background text-foreground">
        <header className="flex h-page-head items-center justify-between border-b border-border px-margin">
          <h1 className="font-display text-page-title">Course kit</h1>
          <p className="text-small text-muted-foreground">Test page · Winter 2027 · against Plan A</p>
        </header>

        <section aria-labelledby="list-h" className="bg-card">
          <h2 id="list-h" className="sr-only">
            Section rows as Courses shows them
          </h2>
          {courses.map((course) => (
            <article key={course.code} aria-label={`${course.code} ${course.title}`} className="border-b border-border pb-2">
              <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 px-margin pb-1 pt-3 max-tablet:grid-cols-1 max-tablet:gap-0.5">
                <span className="font-mono text-data font-medium">{course.code}</span>
                <span className="text-[0.9375rem] font-medium">{course.title}</span>
              </div>
              <div className="mx-margin tablet:ml-[calc(var(--margin)+96px+12px)]">
                <SectionList
                  sections={course.sections}
                  term={WINTER_2027}
                  label={`${course.code} sections`}
                  maxVisible={course.collapsed === true ? 2 : undefined}
                  expanded={expanded[course.code] ?? false}
                  onExpandedChange={(open) => setExpanded((current) => ({ ...current, [course.code]: open }))}
                />
              </div>
            </article>
          ))}
        </section>

        <section aria-labelledby="detail-h" className="grid gap-x-7 border-b border-border px-margin pb-8 pt-7 lg:grid-cols-[220px_minmax(0,1fr)]">
          <p className="pb-3 text-small text-muted-foreground lg:pb-0">
            Seat counts sit between the dashed rules. Rooms and instructors for Winter 2027 are not posted yet.
          </p>
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-4 border-b-2 border-ink pb-3">
              <h2 id="detail-h" className="text-title-2">
                9 sections
              </h2>
              <span className="text-small text-muted-foreground">By type, then number</span>
            </div>
            <SectionList sections={live.cs341} term={WINTER_2027} label="CS 341 sections" variant="detail" live={liveSeats} />
          </div>
        </section>

        <section aria-labelledby="ratings-h" className="grid gap-x-7 gap-y-6 px-margin pb-12 pt-7 lg:grid-cols-[220px_minmax(0,1fr)]">
          <p className="text-small text-muted-foreground">From 737 UW Flow reviews. Each is out of 5; the word says where it sits.</p>
          <div className="grid min-w-0 gap-8">
            <div className="max-w-[640px]">
              <h2 id="ratings-h" className="border-b-2 border-ink pb-3 text-title-2">
                Ratings
              </h2>
              <RatingBar kind="liked" value={4.3} />
              <RatingBar kind="easy" value={2.6} />
              <RatingBar kind="useful" value={4.9} />
              <RatingBar kind="liked" value={0} />
            </div>
            <div className="flex flex-wrap items-start gap-8">
              <p className="flex gap-6">
                <RatingBadge kind="liked" value={3.9} />
                <RatingBadge kind="easy" value={2.2} />
                <RatingBadge kind="useful" value={null} />
                <RatingBadge kind="liked" value={3.7} layout="short" />
              </p>
              <CourseMiniCard course={{ id: "CS 341", title: "Algorithms", breadth: "Applied Science", ratings: { liked: 4.3, easy: 2.6, useful: 4.9 } }} />
              <SeatBadge seats={section(4904).seats} size="large" asOf={new Date(2026, 10, 19, 15, 22)} />
            </div>
          </div>
        </section>
      </div>
    </PlanPreferencesProvider>
  );
}
