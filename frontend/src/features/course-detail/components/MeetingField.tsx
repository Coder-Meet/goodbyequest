import { useMemo } from "react";
import type { Section } from "@/domain/section";
import { FIELD_DAYS, FIELD_ROWS, meetingLattice } from "../lib/meetingField";
import { type SectionHighlight, useHighlightedSection } from "../sectionHighlight";

const WIDTH = 240;
const HEIGHT = 168;
const CELL_WIDTH = WIDTH / FIELD_DAYS.length;
const ROW_HEIGHT = HEIGHT / FIELD_ROWS;

/** A lit cell's emphasis: full for what is in focus, dimmed for the rest. */
type Tone = "full" | "dim" | "faint";

function toneOf(classNumbers: readonly number[], highlighted: number | null, planned: ReadonlySet<number>): Tone {
  if (highlighted !== null) return classNumbers.includes(highlighted) ? "full" : "faint";
  if (planned.size === 0) return "full";
  return classNumbers.some((classNumber) => planned.has(classNumber)) ? "full" : "dim";
}

export interface MeetingFieldProps {
  sections: readonly Section[];
  /** This course's sections in the student's plan: drawn solid, the rest dimmed. */
  planned: ReadonlySet<number>;
  highlight: SectionHighlight;
  caption: string;
}

/**
 * The header's 240 × 168 meeting field (DESIGN-SPEC f, Course): the week from Monday to Friday,
 * 08:00 to 20:00, by half hours, each cell lit where a section meets. Pointing at or focusing a
 * section in the table lights that section's hours alone. A picture of the table below, which says
 * the same in words, so it is hidden from assistive technology.
 */
export function MeetingField({ sections, planned, highlight, caption }: MeetingFieldProps) {
  const lattice = useMemo(() => meetingLattice(sections), [sections]);
  const highlighted = useHighlightedSection(highlight);
  return (
    <figure aria-hidden="true" className="cd-field">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} focusable="false">
        {lattice.flatMap((cells, row) =>
          cells.map((classNumbers, column) => {
            const lit = classNumbers.length > 0;
            return (
              <rect
                key={`${row}:${column}`}
                className={lit ? "l" : "u"}
                data-tone={lit ? toneOf(classNumbers, highlighted, planned) : undefined}
                x={column * CELL_WIDTH}
                y={row * ROW_HEIGHT}
                width={CELL_WIDTH - 3}
                height={ROW_HEIGHT - 1.5}
              />
            );
          }),
        )}
      </svg>
      <figcaption className="text-small">{caption}</figcaption>
    </figure>
  );
}
