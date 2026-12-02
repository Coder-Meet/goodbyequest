import { WarningIcon } from "@/components/common/icons";
import type { Section } from "@/domain/section";
import { sectionCode } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { formatDays } from "@/lib/format";
import { BACK_TO_BACK_MINUTES, type Walk, type WalkLevel } from "../../lib/walks";
import { PanelSection } from "./PanelSection";

const LEVEL_WORD: Readonly<Record<WalkLevel, string>> = { comfortable: "comfortable", tight: "tight", long: "long", unknown: "walk" };

const minutes = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(1)} min`;

function Pair({ section }: { section: Section }) {
  return (
    <span>
      <span className="font-mono font-semibold">{section.courseId}</span> <span className="font-mono text-muted-foreground">{sectionCode(section)}</span>
    </span>
  );
}

/** The walk's two lines: the time and its word, or for two rooms in one building the building and "same building". */
function WalkTime({ walk }: { walk: Walk }) {
  if (walk.sameBuilding !== null) {
    return (
      <>
        <span className="font-mono text-dense font-semibold">{walk.sameBuilding}</span>
        <span className="text-small text-muted-foreground">same building</span>
      </>
    );
  }
  return (
    <>
      <span className="font-mono text-dense font-semibold">{walk.minutes === null ? "? min" : minutes(walk.minutes)}</span>
      <span className={cn("text-small", walk.level === "tight" || walk.level === "long" ? "text-warning" : "text-muted-foreground")}>{LEVEL_WORD[walk.level]}</span>
    </>
  );
}

/**
 * Walking times (SC-44, SC-45; spec f): each back-to-back pair with its days and gap, and the walk:
 * the building for two rooms in one building, else comfortable, tight or long, "? min" when no one
 * knows, and a warning when the walk is longer than the gap. While every room reads "UW U" every
 * walk is unknown, and the section says why.
 */
export function WalksSection({ walks, sections, termLabel }: { walks: readonly Walk[]; sections: readonly Section[]; termLabel: string }) {
  const inPerson = sections.filter((section) => section.meeting === "scheduled" && section.location.kind !== "online");
  const roomsUnposted = inPerson.length > 0 && inPerson.every((section) => section.location.kind === "tba");
  return (
    <PanelSection title="Walking times" count={walks.length === 0 ? undefined : walks.length} aside={walks.length === 0 ? undefined : `within ${BACK_TO_BACK_MINUTES} min`}>
      {inPerson.length < 2 ? (
        <p className="text-small text-muted-foreground">Add at least 2 in-person courses to see walking times.</p>
      ) : walks.length === 0 ? (
        <p className="text-small text-muted-foreground">No back-to-back classes within 30 minutes of each other.</p>
      ) : (
        <ul className="grid gap-2.5">
          {walks.map((walk) => (
            <li
              key={`${walk.from.classNumber}>${walk.to.classNumber}:${walk.gapMinutes}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-rule-faint py-2 last:border-b-0"
            >
              <span className="grid gap-0.5 text-dense">
                <Pair section={walk.from} />
                <span>
                  <span className="px-0.5 text-subtle" aria-hidden="true">
                    →
                  </span>
                  <span className="sr-only">to </span>
                  <Pair section={walk.to} />
                </span>
              </span>
              <span className="row-span-2 grid justify-items-end leading-tight">
                <WalkTime walk={walk} />
              </span>
              <span className="text-small text-muted-foreground">
                {formatDays(walk.days)} · <span className="font-mono">{walk.gapMinutes} min</span> gap
                {walk.tooLong && (
                  <span className="ml-1 inline-flex items-center gap-1 text-warning">
                    <WarningIcon size={16} />
                    longer than the gap
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {roomsUnposted && walks.length > 0 && (
        <p className="text-small text-muted-foreground">
          Every {termLabel} room reads “UW U”: on campus, room not posted. Walks show <b className="font-mono">? min</b> until UW posts rooms.
        </p>
      )}
    </PanelSection>
  );
}
