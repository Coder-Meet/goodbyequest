import { ConflictTag, Kbd, ProposalTag, SlotMeter } from "@/components/common/Counts";
import { Meter } from "@/components/common/Meter";
import { SeatCount } from "@/components/common/SeatCount";
import { StatTile } from "@/components/common/StatTile";
import { StatusBadge } from "@/components/common/StatusBadge";
import { type SectionKind, Tag, TypeShape } from "@/components/common/Tag";
import { Progress } from "@/components/ui/progress";
import { GallerySection, Specimen, ThemePair } from "../Specimen";

const TAGS: readonly [string, string, string][] = [
  ["LEC 001", "Lecture", "Square. The plain block."],
  ["TUT 101", "Tutorial", "Quarter-round top-right corner."],
  ["TST 201", "Test", "Dashed outline, no plate."],
  ["LAB 021", "Lab", "Clipped corner. Illustrative: no Winter 2027 lab in the captures."],
  ["SEM 001", "Seminar", "Notched corner. Illustrative."],
  ["LEC 081", "Online lecture", "Online, with no meeting time: it goes on the no-set-time shelf."],
];

const SHAPES: readonly [SectionKind, string][] = [
  ["LEC", "Lectures"],
  ["TUT", "Tutorials"],
  ["LAB", "Labs"],
  ["SEM", "Seminars"],
  ["TST", "Tests"],
];

export function StatusSection() {
  return (
    <GallerySection id="tags" title="Tags, seats, status" note="Never print a field the data does not have.">
      <Specimen
        title="Section tags: type and number, as UW sends them"
        caption="A plate of translucent ink whose top-right corner repeats the type; the three letters carry it for everyone. Old data with a bare number reads “Sec 101” on a square plate."
      >
        <ThemePair>
          <ul className="grid grid-cols-3 gap-4 max-tablet:grid-cols-2">
            {TAGS.map(([label, name, note]) => (
              <li key={label} className="grid content-start justify-items-start gap-1.5">
                <Tag label={label} />
                <span className="font-semibold">{name}</span>
                <span className="text-small text-muted-foreground">{note}</span>
              </li>
            ))}
            <li className="grid content-start justify-items-start gap-1.5">
              <Tag label="101" />
              <span className="font-semibold">Old data</span>
              <span className="text-small text-muted-foreground">A bare section number.</span>
            </li>
          </ul>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {SHAPES.map(([kind, word]) => (
              <span key={kind} className="inline-flex items-center gap-2 text-dense">
                <TypeShape kind={kind} />
                <b className="font-semibold">{word}</b>
              </span>
            ))}
          </div>
        </ThemePair>
      </Specimen>
      <Specimen
        title="Seats"
        caption="The count in ink, the capacity one step muted, a 48 × 4 meter below; Full adds an ink end cap. 127 of 125 is Full (illustrative). 0/0 reads “Seats N/A” and gets no Watch."
      >
        <ThemePair>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            <span className="inline-flex items-center gap-3">
              <SeatCount enrolled={57} capacity={81} status="open" />
              <StatusBadge tone="open" />
            </span>
            <span className="inline-flex items-center gap-3">
              <SeatCount enrolled={73} capacity={81} status="nearlyFull" />
              <StatusBadge tone="nearlyFull" />
            </span>
            <span className="inline-flex items-center gap-3">
              <SeatCount enrolled={68} capacity={68} status="full" />
              <StatusBadge tone="full" />
            </span>
            <span className="inline-flex items-center gap-3">
              <SeatCount enrolled={127} capacity={125} status="full" />
              <StatusBadge tone="full" />
            </span>
            <span className="inline-flex items-center gap-3">
              <SeatCount enrolled={0} capacity={0} status="unknown" />
            </span>
            <SeatCount enrolled={250} capacity={250} status="full" size="large" />
          </div>
        </ThemePair>
      </Specimen>
      <Specimen title="Counts and meters" caption="Numbers only where there is an order or a reference. The usage meter is ink; it turns amber with a word above 80% and red only at the limit.">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <span className="inline-flex items-center gap-2 text-small text-muted-foreground">
            <SlotMeter used={4} total={5} /> watchlist slots
          </span>
          <span className="inline-flex items-center gap-2 text-small text-muted-foreground">
            <ProposalTag number={1} /> a proposal
          </span>
          <span className="inline-flex items-center gap-2 text-small text-muted-foreground">
            <ProposalTag number={1} applied /> applied
          </span>
          <span className="inline-flex items-center gap-2 text-small text-muted-foreground">
            <ConflictTag number={1} /> a conflict
          </span>
          <span className="inline-flex items-center gap-2 text-small text-muted-foreground">
            <Kbd>/</Kbd> search
          </span>
        </div>
        <div className="grid grid-cols-3 gap-6 max-lg:grid-cols-1">
          <StatTile label="AI budget" value="$0.00" unit="of $5.00">
            <Meter value={0.0004} tone="ink" width="wide" />
            <span className="text-small text-muted-foreground">Less than a cent so far.</span>
          </StatTile>
          <StatTile label="AI budget" value="$4.41" unit="of $5.00">
            <Progress aria-label="AI budget used" value={88} tone="nearlyFull" className="w-40" />
            <StatusBadge tone="nearlyFull">Nearly used up</StatusBadge>
          </StatTile>
          <StatTile label="AI budget" value="$5.00" unit="of $5.00">
            <Progress aria-label="AI budget used" value={100} tone="full" className="w-40" />
            <StatusBadge tone="full">Limit reached</StatusBadge>
          </StatTile>
        </div>
      </Specimen>
    </GallerySection>
  );
}
