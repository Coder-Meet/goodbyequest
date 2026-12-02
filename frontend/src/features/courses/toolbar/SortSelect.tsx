import type { CourseSort } from "@/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SORT_OPTIONS } from "./options";

export interface SortSelectProps {
  value: CourseSort;
  onChange: (sort: CourseSort) => void;
  /** `bare` after a printed "Sort" in the filter bar; `field`, a boxed select, on phones. */
  variant: "bare" | "field";
}

/** The sort (CO-06, CO-07): always in reach, outside the filters, and not counted as one. */
export function SortSelect({ value, onChange, variant }: SortSelectProps) {
  return (
    <span className="inline-flex items-center gap-2">
      {variant === "bare" && (
        <span aria-hidden="true" className="text-small text-muted-foreground">
          Sort
        </span>
      )}
      <Select
        value={value}
        onValueChange={(chosen) => {
          const option = SORT_OPTIONS.find((candidate) => candidate.value === chosen);
          if (option !== undefined) onChange(option.value);
        }}
      >
        <SelectTrigger variant={variant} aria-label="Sort" className={variant === "field" ? "w-auto gap-3" : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align={variant === "bare" ? "end" : "start"} className="min-w-[180px]">
          {SORT_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </span>
  );
}
