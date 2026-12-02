import { type CSSProperties, type ReactElement, useState } from "react";
import { ConflictTag, ProposalTag } from "@/components/common/Counts";
import { CheckIcon } from "@/components/common/icons";
import { PenProposalMark, PenTick } from "@/components/common/pen/Pen";
import { CodeText } from "@/lib/codeText";
import { useInView } from "@/lib/hooks/useInView";
import { HOW } from "../chapterContent";
import { fieldClass, outlineClass } from "../courseField";
import { type HowBlock, howBlocks, howSentences, howStory, type Step, STEPS } from "../how";
import { useScrollStep } from "../useScrollStep";
import { clock, dayName, hoursFrom, timeRange, WEEKDAYS } from "../week";

/** The figure's week runs from 09:00, nine hours. */
const FROM_HOUR = 9;
const GUTTER_HOURS = Array.from({ length: 9 }, (_, index) => FROM_HOUR + index);

const STORY = howStory();
const BLOCKS = howBlocks(STORY);
const SENTENCES = howSentences(STORY);

/** Where something sits in a day column, in hours from the top of the figure's week. */
const atTime = (minutes: number, offsetPx = 0): CSSProperties => ({
  top: `calc(${hoursFrom(minutes, FROM_HOUR)} * var(--lp-hour) + ${offsetPx}px)`,
});

/**
 * Where an hour's label sits in the gutter: centred on its rule, except the first, which has no rule
 * above the week's top edge to centre on and sits just inside it (the CSS drops its centring).
 */
const gutterTop = (index: number): string => (index === 0 ? "3px" : `calc(${index} * var(--lp-hour))`);

const stepsAttr = (steps: readonly Step[]) => steps.join(" ");

const LOOK_CLASS: Readonly<Record<HowBlock["look"], string>> = {
  plain: "",
  conflictLeft: "lp-blk--half lp-blk--left",
  conflictRight: "lp-blk--half lp-blk--right",
  proposed: "lp-blk--proposed",
};

function Block({ block }: { block: HowBlock }) {
  const { meeting, look, steps } = block;
  const { section, start, end } = meeting;
  const minutes = end - start;
  return (
    <span
      data-steps={stepsAttr(steps)}
      data-type={section.type}
      className={`lp-blk ${LOOK_CLASS[look]} ${look === "proposed" ? outlineClass(section) : fieldClass(section)}`}
      style={{ ...atTime(start, 1), height: `calc(${minutes / 60} * var(--lp-hour) - 2px)` }}
    >
      <span className="lp-blk__code">{section.courseId}</span>
      <span className="lp-blk__label">{section.label}</span>
      {look === "proposed" ? (
        <span className="lp-blk__proposed">Proposed</span>
      ) : (
        minutes >= 70 && <span className="lp-blk__time">{timeRange(start, end)}</span>
      )}
    </span>
  );
}

/**
 * The week in three states, printed (DESIGN-SPEC f, How it works). It is a picture: the sentence
 * under it says the same in words, so assistive tech reads that instead.
 */
function HowWeek() {
  const { conflict, incomingFirst } = STORY;
  // The pen draws once the figure is in view (DESIGN-SPEC e, Pen marks). Its marks are mounted then,
  // rather than mounted waiting: a mark hidden by its waiting clip never counts as in view in Chromium.
  const { ref, inView } = useInView<HTMLDivElement>({ threshold: 0.4, once: true });
  return (
    <div ref={ref} className="lp-cal" aria-hidden="true">
      <div className="lp-cal__head">
        <span />
        {WEEKDAYS.map((day) => (
          <span key={day}>{dayName(day)}</span>
        ))}
      </div>
      <div className="lp-cal__body">
        <div className="lp-cal__lines" />
        <div className="lp-cal__gutter">
          {GUTTER_HOURS.map((hour, index) => (
            <span key={hour} style={{ top: gutterTop(index) }}>
              {clock(hour * 60)}
            </span>
          ))}
        </div>
        {WEEKDAYS.map((day) => (
          <div key={day} className="lp-cal__col">
            {BLOCKS.filter((block) => block.meeting.day === day).map((block) => (
              <Block key={`${block.meeting.section.classNumber}-${block.look}-${stepsAttr(block.steps)}`} block={block} />
            ))}
            {day === conflict.day && (
              <span data-steps="1 2" className="lp-cal__conflict" style={atTime(conflict.start, -10)}>
                <ConflictTag number={1} />
              </span>
            )}
            {inView && day === incomingFirst.day && (
              <>
                <span data-steps="2" className="lp-cal__proposal" style={atTime(incomingFirst.start, -40)}>
                  <PenProposalMark number={1} draw="mount" />
                </span>
                <span data-steps="3" className="lp-cal__tick" style={atTime(incomingFirst.start, -2)}>
                  <PenTick draw="mount" className="size-full" />
                </span>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const SENTENCE_MARK: Readonly<Record<Step, ReactElement>> = {
  1: <ConflictTag number={1} className="mr-1.5 align-[1px]" />,
  2: <ProposalTag number={1} className="mr-2 align-[1px]" />,
  3: <CheckIcon size={16} className="mr-1.5 inline-block align-[-3px] text-success" />,
};

/**
 * "Schedule AI fixes conflict 01 on your week." with the three steps beside the real week. On a wide
 * screen with motion allowed the section is tall and the week stays pinned while the state follows
 * the scroll; elsewhere it shows the proposal, the second state.
 */
export function HowItWorks() {
  const [section, setSection] = useState<HTMLElement | null>(null);
  const { step, linked, settled } = useScrollStep(section);
  return (
    <section
      ref={setSection}
      id="how-it-works"
      aria-labelledby="lp-how-title"
      data-step={step}
      data-settled={settled || undefined}
      className={`lp-how dark${linked ? " lp-how--linked" : ""}`}
    >
      <div className="lp-how__pin">
        <div className="lp-how__text">
          <h2 id="lp-how-title" className="type-display text-display-l">
            {HOW.title}
          </h2>
          <ol className="lp-steps">
            {HOW.steps.map((item, index) => (
              <li key={item.name} className="lp-step" data-current={STEPS[index] === step || undefined}>
                <span className="lp-step__n font-mono text-small">
                  {index + 1} of {HOW.steps.length}
                </span>
                <b>{item.name}</b>
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <HowWeek />
          <div className="lp-how__sentences" aria-live={settled ? "polite" : undefined}>
            {STEPS.map((sentenceStep) => (
              <p key={sentenceStep} data-steps={sentenceStep}>
                {SENTENCE_MARK[sentenceStep]}
                <CodeText text={SENTENCES[sentenceStep].text} codes={SENTENCES[sentenceStep].codes} />
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
