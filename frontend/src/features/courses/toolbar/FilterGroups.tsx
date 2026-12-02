import type { ReactNode } from "react";
import type { CourseSearchParams } from "@/api";
import { Checkbox } from "@/components/common/Checkbox";
import { PillGroup } from "@/components/common/Choices";
import type { FilterChange } from "../useCourseSearchParams";
import { ALL_BREADTHS, BREADTH_OPTIONS, LEVEL_OPTIONS, METRIC_OPTIONS, RATING_OPTIONS } from "./options";

export interface FilterGroupsProps {
  params: CourseSearchParams;
  update: (change: FilterChange) => void;
  /** `bar`: the two written rows above the list on wider screens. `sheet`: one group under another, in the phone's sheet. */
  layout: "bar" | "sheet";
  /** The bar's second row ends with the sort and the count. */
  end?: ReactNode;
}

/**
 * The filters as written option groups (DESIGN-SPEC e, Option group; f, Courses), all single-choice
 * (CO-06): breadth, level, minimum rating and, once a minimum is chosen, the rating it applies to
 * (CO-09), then "Offered this term". Every choice searches again at once (CO-08).
 */
export function FilterGroups({ params, update, layout, end }: FilterGroupsProps) {
  const breadth = (
    <PillGroup
      label="Breadth"
      options={BREADTH_OPTIONS}
      value={params.breadth ?? ALL_BREADTHS}
      onChange={(value) => update({ breadth: value === ALL_BREADTHS ? null : value })}
    />
  );
  const level = <PillGroup label="Level" options={LEVEL_OPTIONS} value={String(params.minLevel)} onChange={(value) => update({ minLevel: Number(value) })} />;
  const rating = (
    <PillGroup
      label="Minimum rating"
      options={RATING_OPTIONS}
      value={String(params.minRating)}
      onChange={(value) => update({ minRating: Number(value) })}
    />
  );
  const metric = params.minRating > 0 && (
    <PillGroup label="Applies to" options={METRIC_OPTIONS} value={params.ratingMetric} onChange={(value) => update({ ratingMetric: value })} />
  );
  const offered = (
    <Checkbox label="Offered this term" checked={params.offeredOnly} onChange={(event) => update({ offeredOnly: event.target.checked })} />
  );

  if (layout === "sheet") {
    return (
      <div className="grid content-start gap-[18px]">
        {breadth}
        {level}
        {rating}
        {metric}
        {offered}
      </div>
    );
  }

  const row = "flex flex-wrap items-center gap-x-7 gap-y-2";
  return (
    <div role="group" aria-label="Filters and sort" className="grid gap-2">
      <div className={row}>
        {breadth}
        {level}
      </div>
      <div className={row}>
        {rating}
        {metric}
        {offered}
        {end !== undefined && <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-1">{end}</div>}
      </div>
    </div>
  );
}
