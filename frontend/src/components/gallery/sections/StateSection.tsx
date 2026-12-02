import { useState } from "react";
import { SegmentedControl } from "@/components/common/Choices";
import { RefreshIcon, ArrowLeftIcon } from "@/components/common/icons";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorPanel, ErrorState } from "@/components/states/ErrorState";
import { OfflineStrip } from "@/components/states/OfflineBanner";
import { QueryBoundary, type QueryLike } from "@/components/states/QueryBoundary";
import { PageSkeleton, SkeletonRows } from "@/components/states/Skeletons";
import { LoadingLine } from "@/components/states/Stepper";
import { Button } from "@/components/ui/button";
import { GallerySection, Specimen } from "../Specimen";

type Outcome = "pending" | "error" | "empty" | "success";
const OUTCOMES = [
  { value: "pending", label: "Loading" },
  { value: "error", label: "Error" },
  { value: "empty", label: "Empty" },
  { value: "success", label: "Data" },
] as const;

const refetch = () => undefined;
const queryFor = (outcome: Outcome): QueryLike<string[]> => {
  switch (outcome) {
    case "pending":
      return { status: "pending", refetch };
    case "error":
      return { status: "error", error: new Error("timeout"), refetch };
    case "empty":
      return { status: "success", data: [], refetch };
    case "success":
      return { status: "success", data: ["CS 341 Algorithms", "CS 479 Neural Networks"], refetch };
  }
};

/** Today at 15:22, so the strip prints the copy deck's "at 15:22" whatever day the gallery is opened. */
function todayAt(hours: number, minutes: number): Date {
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date;
}

export function StateSection() {
  const [outcome, setOutcome] = useState<Outcome>("error");
  return (
    <GallerySection id="states" title="Loading, empty, error" note="Still, named, in place. Never a spinner; never the empty state in place of an error.">
      <div className="grid grid-cols-2 gap-8 max-lg:grid-cols-1">
        <Specimen title="Loading" caption="Still ruled rows with 10px bars; a slow pulse starts only after 400ms. The words say what is loading.">
          <SkeletonRows label="Loading sections…" />
          <LoadingLine>Loading your watchlist…</LoadingLine>
        </Specimen>
        <Specimen title="Error, in place" caption="A Full mark, what happened, what still works and when, and Retry.">
          <div className="border-t-2 border-t-ink bg-card">
            <ErrorState message="Couldn’t refresh seats. Showing seats from 15:22." onRetry={refetch} />
            <ErrorState message="That query was a bit complex and timed out. Try breaking it into smaller questions." />
          </div>
        </Specimen>
      </div>
      <Specimen title="A page that broke" caption="720px at most, the card ground, the actions, and the error’s details folded away.">
        <ErrorPanel
          title="Courses didn’t load."
          details={"ApiError: timeout\n  at GET /api/courses/search (20000 ms)"}
          actions={
            <>
              <Button>
                <RefreshIcon />
                Try again
              </Button>
              <Button variant="secondary">
                <ArrowLeftIcon />
                Go back
              </Button>
            </>
          }
        >
          Something broke while drawing this page. Nothing you saved is affected, and the menu, your schedule and your chats still work.
        </ErrorPanel>
      </Specimen>
      <div className="grid grid-cols-2 gap-8 max-lg:grid-cols-1">
        <Specimen title="Empty" caption="The structure, one sentence, one action. No pen, no illustration.">
          <div className="border-t-2 border-t-ink bg-card">
            <EmptyState
              title="No courses found."
              action={
                <>
                  <Button variant="link">Remove Humanities</Button>
                  <Button variant="link">Clear all</Button>
                </>
              }
            >
              Nothing matches “cs 999” with Humanities and a 4.0+ rating.
            </EmptyState>
          </div>
        </Specimen>
        <Specimen title="Every outcome of a request" caption="QueryBoundary draws loading, error with Retry, empty and data from one query result.">
          <SegmentedControl label="Outcome" options={OUTCOMES} value={outcome} onChange={setOutcome} />
          <div className="border-t-2 border-t-ink bg-card">
            <QueryBoundary
              query={queryFor(outcome)}
              loading={<SkeletonRows rows={2} label="Loading courses…" className="border-t-0" />}
              isEmpty={(courses) => courses.length === 0}
              empty={<EmptyState title="No courses yet." />}
              errorMessage="Couldn’t load courses. Your schedules and chats still work."
            >
              {(courses) => (
                <ul>
                  {courses.map((course) => (
                    <li key={course} className="flex min-h-10 items-center border-b border-border px-3">
                      {course}
                    </li>
                  ))}
                </ul>
              )}
            </QueryBoundary>
          </div>
        </Specimen>
      </div>
      <Specimen
        title="Offline"
        caption="An ink strip under the page head, with the time the page’s data is from; a page that cannot say how old its data is says when the connection went instead. Queries pause until the connection is back."
      >
        <OfflineStrip dataFrom={todayAt(15, 22)} offlineSince={todayAt(15, 31)} showing="courses" />
        <OfflineStrip dataFrom={null} offlineSince={todayAt(15, 31)} />
      </Specimen>
      <Specimen title="A page still loading" caption="The page head’s bar, the sentence, and the rows it is waiting for.">
        <div className="border border-border bg-background">
          <PageSkeleton label="Checking your sign-in…" rows={3} />
        </div>
      </Specimen>
    </GallerySection>
  );
}
