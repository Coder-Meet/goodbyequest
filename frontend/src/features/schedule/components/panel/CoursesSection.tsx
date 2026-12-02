import { useState } from "react";
import { RemoveIcon } from "@/components/common/icons";
import { useRovingRadio } from "@/components/common/useRovingRadio";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Section } from "@/domain/section";
import { type CourseSlot, CourseCodeLink, sectionCode, sortSections } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { COURSE_COLOURS, colourName, coursesBySlot } from "../../lib/colours";
import { PanelSection } from "./PanelSection";

export interface CoursesSectionProps {
  scheduleName: string;
  sections: readonly Section[];
  slots: ReadonlyMap<string, CourseSlot>;
  onColour: (courseId: string, slot: CourseSlot) => void;
  /** Asks first, then takes every section of the course out (SC-37). */
  onRemoveCourse: (courseId: string) => void;
}

/** Courses in the order a student reads them, each with its sections in UW's order. */
function courseRows(sections: readonly Section[]): { courseId: string; sections: Section[] }[] {
  const byCourse = new Map<string, Section[]>();
  for (const section of sortSections(sections)) byCourse.set(section.courseId, [...(byCourse.get(section.courseId) ?? []), section]);
  return [...byCourse.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([courseId, list]) => ({ courseId, sections: list }));
}

/** "LEC 001, TUT 101", and how the sections without a time meet ("LEC 081 · online"). */
function sectionList(sections: readonly Section[]): string {
  const codes = sections.map(sectionCode).join(", ");
  if (sections.every((section) => section.meeting === "scheduled")) return codes;
  return sections.some((section) => section.meeting === "online") ? `${codes} · online` : `${codes} · time TBA`;
}

/**
 * Courses (SC-38, SC-40; spec f): one row per course with its colour (a button that opens the
 * picker), its code (the course page), its sections, and Remove (which asks first). Every control
 * shows without hover (SC-14).
 */
export function CoursesSection({ scheduleName, sections, slots, onColour, onRemoveCourse }: CoursesSectionProps) {
  const rows = courseRows(sections);
  return (
    <PanelSection title="Courses" count={rows.length} aside={rows.length === 0 ? undefined : plural(sections.length, "section")}>
      {rows.length === 0 ? (
        <p className="text-small text-muted-foreground">None yet. A course takes the next free colour when you add it.</p>
      ) : (
        <ul className="grid gap-2.5">
          {rows.map(({ courseId, sections: list }) => (
            <li key={courseId} className="grid min-h-10 grid-cols-[18px_80px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-rule-faint last:border-b-0">
              <ColourPicker courseId={courseId} slots={slots} onColour={onColour} />
              <CourseCodeLink courseId={courseId} className="font-mono text-data font-medium" />
              <span className="truncate text-small text-muted-foreground">{sectionList(list)}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => onRemoveCourse(courseId)} aria-label={`Remove ${courseId} from ${scheduleName}`}>
                <RemoveIcon size={16} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}

interface ColourPickerProps {
  courseId: string;
  slots: ReadonlyMap<string, CourseSlot>;
  onColour: (courseId: string, slot: CourseSlot) => void;
}

/** The radio values of the eight colours: the roving group works on strings. */
const SLOT_BY_VALUE = new Map(COURSE_COLOURS.map(({ slot }) => [String(slot), slot]));
const SLOT_VALUES = [...SLOT_BY_VALUE.keys()];

/**
 * The 8-colour picker (SC-38; spec f `?state=colour`): names, which course wears each, the current
 * one ringed. One tab stop; the arrow keys change the colour, a click or Enter also closes it.
 */
function ColourPicker({ courseId, slots, onColour }: ColourPickerProps) {
  const [open, setOpen] = useState(false);
  const current = slots.get(courseId) ?? 1;
  const others = coursesBySlot(slots, courseId);
  const choose = (value: string) => {
    const slot = SLOT_BY_VALUE.get(value);
    if (slot !== undefined) onColour(courseId, slot);
  };
  const { onKeyDown, optionProps } = useRovingRadio(SLOT_VALUES, String(current), choose);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="relative size-[18px] after:absolute after:-inset-[13px] after:content-['']"
        data-c={current}
        aria-label={`Colour for ${courseId}: ${colourName(current)}. Change`}
      >
        <span className="block size-full bg-[hsl(var(--cf))] shadow-[inset_0_0_0_1.5px_hsl(var(--cd))]" />
      </PopoverTrigger>
      <PopoverContent className="grid w-[min(312px,calc(100vw-32px))] gap-2.5" aria-label={`Colour for ${courseId}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-ui font-semibold">
            Colour for <span className="cx">{courseId}</span>
          </p>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setOpen(false)}>
            <RemoveIcon size={16} />
          </Button>
        </div>
        <div role="radiogroup" aria-label={`Colour for ${courseId}`} onKeyDown={onKeyDown} className="grid grid-cols-4 gap-2">
          {COURSE_COLOURS.map(({ slot, name }) => {
            const wearers = others.get(slot) ?? [];
            const chosen = slot === current;
            return (
              <button
                key={slot}
                type="button"
                {...optionProps(String(slot))}
                data-c={slot}
                className="grid justify-items-start gap-1 text-left"
                onClick={() => {
                  onColour(courseId, slot);
                  setOpen(false);
                }}
              >
                <span
                  className={cn(
                    "grid h-10 w-full place-items-center bg-[hsl(var(--cf))] font-mono text-small font-semibold text-[hsl(var(--cd))]",
                    chosen && "outline outline-2 outline-offset-2 outline-ink",
                  )}
                >
                  {chosen ? courseId : name}
                </span>
                <span className="text-small leading-[14px] text-muted-foreground">
                  {wearers.length === 0 ? name : `${name} · ${wearers.join(", ")}`}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-small text-muted-foreground">A colour can be used twice; every block prints its code, so the two stay apart.</p>
      </PopoverContent>
    </Popover>
  );
}
