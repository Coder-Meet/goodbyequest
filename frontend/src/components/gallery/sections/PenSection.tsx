import { PenArrow, PenCircle, PenNote, PenProposalMark, PenStrike, PenTick } from "@/components/common/pen/Pen";
import { GallerySection, Specimen } from "../Specimen";

const MARKS = [
  ["Strike", "The hero headline and the reduced mark only. One filled stroke with pressure.", <PenStrike key="s" className="absolute inset-x-3 top-[38px] h-5 w-[calc(100%-24px)]" />],
  ["Circle", "Round a P-number only, on calendar ground, 6px or more clear of anything printed.", <PenCircle key="c" weight={2.5} className="absolute inset-x-4 inset-y-[22px] h-[calc(100%-44px)] w-[calc(100%-32px)]" />],
  ["Tick", "Applied. Shown once, then the change is printed.", <PenTick key="t" className="absolute left-[32%] top-[30px] h-9 w-11" />],
  ["Arrow", "Only with the hero aside, from the note back to the struck word.", <PenArrow key="a" weight={2.5} className="absolute left-[20%] top-6 h-[46px] w-[90px]" />],
] as const;

export function PenSection() {
  return (
    <GallerySection id="pen" title="The pen" note="Four marks, three jobs. Pen means provisional.">
      <ul className="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        {MARKS.map(([name, use, mark]) => (
          <li key={name} className="grid content-start gap-1.5">
            <div className="relative h-24 border-t-2 border-t-ink bg-card">{mark}</div>
            <p className="font-semibold">{name}</p>
            <p className="text-small text-muted-foreground">{use}</p>
          </li>
        ))}
      </ul>
      <Specimen
        title="In use"
        caption="The strike crosses “Quest.” in the hero and nothing else. The P-number is written above the proposed block’s corner and only the numeral is circled. The handwriting is drawn stroke by stroke (a placeholder for Meet’s own hand)."
      >
        <div className="flex flex-wrap items-center justify-around gap-8 border-t-2 border-t-ink bg-card px-6 pb-6 pt-10">
          <span className="whitespace-nowrap font-display text-[2.75rem] leading-none tracking-[-0.03em]">
            Goodbye,{" "}
            <span className="relative inline-block">
              Quest.
              <PenStrike className="absolute -left-[4%] top-[24%] h-1/2 w-[112%]" />
            </span>
          </span>
          <span className="relative">
            <span className="grid h-[72px] w-[180px] content-start gap-px border-2 border-dashed border-c1-line px-2.5 py-1.5 text-foreground">
              <span className="font-mono text-data font-semibold">CS 479</span>
              <span className="font-mono text-small font-medium">LEC 001</span>
              <span className="text-small font-semibold">Proposed</span>
            </span>
            <PenProposalMark number={1} className="absolute -right-1.5 -top-[42px]" />
          </span>
          <span className="flex items-start gap-2">
            <PenArrow weight={2.5} className="h-11 w-20" />
            <PenNote text="you still enrol there, sorry" className="h-[30px]" />
          </span>
        </div>
      </Specimen>
    </GallerySection>
  );
}
