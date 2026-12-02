import { RowCode, RuledCell, RuledHead, RuledHeadCell, RuledRow, RuledTable } from "@/components/common/RuledTable";
import { SeatCount } from "@/components/common/SeatCount";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Tag } from "@/components/common/Tag";
import { AddIcon, BellIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { GallerySection, Specimen } from "../Specimen";

const DENSITIES = [
  ["compact", "Compact 32px · side panels"],
  ["standard", "Standard 40px · sections, settings"],
  ["rich", "Rich 56px · courses, watchlist"],
] as const;

const COURSES = [
  ["CS 341", "Algorithms", "Applied Science · 737 reviews"],
  ["CS 479", "Neural Networks", "Rest, hover, selected"],
  ["MATH 135", "Algebra for Honours Mathematics", "Selected: the tint and a 2px edge"],
] as const;

export function RowSection() {
  return (
    <GallerySection id="rows" title="Rows" note="Typeset lines on rules, at three densities.">
      <Specimen
        title="Three densities"
        caption="One density per list. Hover: the hover ground in 120ms and the code turns cobalt. Selected: the cobalt tint and a 2px edge. Focus: the ring goes round the whole row."
      >
        <div className="grid grid-cols-3 gap-5 max-lg:grid-cols-1">
          {DENSITIES.map(([density, caption]) => (
            <div key={density} className="grid content-start gap-2">
              <span className="text-small text-muted-foreground">{caption}</span>
              <RuledTable label={caption} columns="96px minmax(0, 1fr)">
                {COURSES.map(([code, title, note], index) => (
                  <RuledRow
                    key={code}
                    density={density}
                    interactive
                    selected={index === 2}
                    data-preview={index === 1 ? "hover" : undefined}
                  >
                    <RuledCell>
                      <RowCode>{code}</RowCode>
                    </RuledCell>
                    <RuledCell className="grid">
                      <span className={density === "rich" ? "truncate font-medium" : "truncate"}>{title}</span>
                      {density === "rich" && <span className="truncate text-dense text-subtle">{note}</span>}
                    </RuledCell>
                  </RuledRow>
                ))}
              </RuledTable>
            </div>
          ))}
        </div>
      </Specimen>
      <Specimen
        title="A section table, built from the shared parts"
        caption="Tag, class number, days and time, “Not posted” for what UW has not posted, seats, status and the actions. The course kit composes these into its section row."
      >
        <div className="overflow-x-auto">
          <RuledTable label="CS 341 sections, Winter 2027" columns="84px 48px minmax(150px,180px) minmax(100px,1fr) 88px 100px 160px" className="min-w-[860px]">
            <RuledHead>
              <RuledHeadCell>Section</RuledHeadCell>
              <RuledHeadCell>Class</RuledHeadCell>
              <RuledHeadCell>Days and time</RuledHeadCell>
              <RuledHeadCell>Room, instructor</RuledHeadCell>
              <RuledHeadCell className="text-right">Seats</RuledHeadCell>
              <RuledHeadCell>Status</RuledHeadCell>
              <RuledHeadCell className="sr-only">Actions</RuledHeadCell>
            </RuledHead>
            {[
              { tag: "LEC 001", cls: "5607", when: ["Tue Thu", "10:00–11:20"], seats: [73, 81], tone: "nearlyFull" as const },
              { tag: "LEC 002", cls: "6237", when: ["Mon Wed", "14:30–15:50"], seats: [68, 68], tone: "full" as const },
              { tag: "TUT 101", cls: "5997", when: ["Fri", "10:30–11:20"], seats: [69, 90], tone: "open" as const },
              { tag: "TST 201", cls: "5912", when: ["Mon", "18:00–19:50"], seats: [0, 0], tone: "unknown" as const },
            ].map((section) => (
              <RuledRow key={section.tag} interactive className="min-h-11">
                <RuledCell>
                  <Tag label={section.tag} />
                </RuledCell>
                <RuledCell className="font-mono text-data text-muted-foreground tabular">{section.cls}</RuledCell>
                <RuledCell className="flex items-baseline gap-2 whitespace-nowrap">
                  {section.when[0]} <span className="font-mono text-data tabular">{section.when[1]}</span>
                </RuledCell>
                <RuledCell className="text-dense text-subtle">Not posted</RuledCell>
                <RuledCell className="justify-self-end">
                  <SeatCount enrolled={section.seats[0] ?? 0} capacity={section.seats[1] ?? 0} status={section.tone} />
                </RuledCell>
                <RuledCell>
                  <StatusBadge tone={section.tone} />
                </RuledCell>
                <RuledCell className="flex justify-end">
                  {section.tone === "full" ? (
                    <Button variant="secondary" size="sm">
                      <BellIcon />
                      Watch
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" className="border-border">
                      <AddIcon />
                      Schedule
                    </Button>
                  )}
                </RuledCell>
              </RuledRow>
            ))}
          </RuledTable>
        </div>
      </Specimen>
    </GallerySection>
  );
}
