import type { CSSProperties } from "react";
import { LoadingLine } from "@/components/states/Stepper";
import { Skeleton } from "@/components/ui/skeleton";
import { createSectionHighlight } from "../sectionHighlight";
import { CourseHead } from "./CourseHead";
import { MeetingField } from "./MeetingField";

/** Nothing is pointed at while the page loads. */
const NO_HIGHLIGHT = createSectionHighlight();
const NOTHING_PLANNED: ReadonlySet<number> = new Set();

/** Widths of the four facts' bars, so they read as words of different lengths. */
const FACT_WIDTHS = [70, 110, 150, 90] as const;
const ROW_WIDTHS = ["46%", "59%", "72%", "50%", "63%"] as const;

const width = (value: number | string): CSSProperties => ({ width: value });

/**
 * The course page before its data arrives (CD-02; DESIGN-SPEC m.7): the head with its back control,
 * the plain header with the code from the address and bars where the title and facts go, the empty
 * field, a line saying what is loading, and five still rows under the table's ink rule.
 */
export function CourseLoading({ code }: { code: string }) {
  return (
    <>
      <CourseHead code={code} />
      <div className="cd-hero">
        <div className="cd-hero__text">
          <h1>
            <span className="cd-hero__code">{code}</span>
            <span aria-hidden="true" className="cd-bar cd-bar--title" />
          </h1>
          <div aria-hidden="true" className="cd-facts">
            {FACT_WIDTHS.map((factWidth) => (
              <div key={factWidth}>
                <span className="cd-bar" style={width(Math.round(factWidth * 0.6))} />
                <span className="cd-bar cd-bar--value" style={width(factWidth)} />
              </div>
            ))}
          </div>
        </div>
        <MeetingField sections={[]} planned={NOTHING_PLANNED} highlight={NO_HIGHLIGHT} caption="" />
      </div>
      <LoadingLine className="min-h-10 border-b border-border px-margin">{`Loading ${code}…`}</LoadingLine>
      <div aria-hidden="true" className="cd-skel">
        {ROW_WIDTHS.map((rowWidth) => (
          <div key={rowWidth} className="grid h-10 grid-cols-[64px_minmax(0,1fr)_32px] items-center gap-8 border-b border-border px-3">
            <Skeleton className="w-16" />
            <Skeleton style={width(rowWidth)} />
            <Skeleton className="w-8" />
          </div>
        ))}
      </div>
    </>
  );
}
