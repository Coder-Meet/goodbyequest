import { PLAN_NAME, planAfterSwap, planBeforeSwap, type PrintedSection, sectionByClass, sectionsOfCourse, SWAP } from "./snapshot";
import { clock, type Conflict, conflictsOf, dayName, type Meeting, meetingsOf, sectionName, timeRange, withoutTime } from "./week";

/**
 * How it works (DESIGN-SPEC f): Plan A's real conflict, Schedule AI's one proposal, and the plan once
 * it is applied, drawn as one week in three states. All of it is worked out from the snapshot, so the
 * sentences under the week say what the data says; how.test.ts holds them to the design's words.
 */

export type Step = 1 | 2 | 3;
export const STEPS: readonly Step[] = [1, 2, 3];

/** How a block is drawn: as itself, as one half of a conflict, or dashed, as a proposal. */
export type BlockLook = "plain" | "conflictLeft" | "conflictRight" | "proposed";

export interface HowBlock {
  meeting: Meeting;
  look: BlockLook;
  /** The states the block is drawn in. */
  steps: readonly Step[];
}

interface HowStory {
  conflict: Conflict;
  /** The lecture the swap takes out, and the one it brings in. */
  outgoing: PrintedSection;
  incoming: PrintedSection;
  /** The incoming lecture's first block: P1 is written above it, and the tick lands on it. */
  incomingFirst: Meeting;
  /** The section the outgoing lecture clashes with, which stays put. */
  staying: PrintedSection;
  /** What the course's remaining lecture clashes with, which is why the incoming one is the only fit. */
  otherClash: PrintedSection;
  /** The plan's one section with no set time, which stays on the shelf. */
  shelved: PrintedSection;
}

/** The facts the drawing and its three sentences rest on. Throws if the snapshot no longer tells this story. */
export function howStory(): HowStory {
  const [conflict, ...moreConflicts] = conflictsOf(planBeforeSwap());
  const outgoing = sectionByClass(SWAP.from);
  const incoming = sectionByClass(SWAP.to);
  const [incomingFirst] = meetingsOf([incoming]);
  const [shelved, ...moreShelved] = withoutTime(planAfterSwap());
  if (conflict === undefined || moreConflicts.length > 0 || incomingFirst === undefined || shelved === undefined || moreShelved.length > 0) {
    throw new Error(`${PLAN_NAME} is drawn with one conflict, a timed proposal and one shelved section.`);
  }
  const staying = conflict.first.section === outgoing ? conflict.second.section : conflict.first.section;

  const keep = planBeforeSwap().filter((section) => section !== outgoing);
  const [otherClash] = sectionsOfCourse("CS 479")
    .filter((section) => section.type === outgoing.type && section !== outgoing && section !== incoming)
    .flatMap((other) =>
      conflictsOf([...keep, other]).map(({ first, second }) => (first.section === other ? second.section : first.section)),
    );
  if (otherClash === undefined) throw new Error("The course’s other lecture clashes with the plan too.");

  return { conflict, outgoing, incoming, incomingFirst, staying, otherClash, shelved };
}

const isSame = (a: Meeting, b: Meeting) => a.section === b.section && a.day === b.day;

/** Every block of the three states. The section that stays is half the conflict until the swap, then plain. */
export function howBlocks({ conflict, outgoing, incoming }: HowStory): HowBlock[] {
  const sideOf = (meeting: Meeting): BlockLook | null => {
    if (isSame(meeting, conflict.first)) return "conflictLeft";
    return isSame(meeting, conflict.second) ? "conflictRight" : null;
  };
  const saved = meetingsOf(planBeforeSwap()).flatMap((meeting): HowBlock[] => {
    const side = sideOf(meeting);
    if (meeting.section === outgoing) return [{ meeting, look: side ?? "plain", steps: [1, 2] }];
    if (side === null) return [{ meeting, look: "plain", steps: STEPS }];
    return [
      { meeting, look: side, steps: [1, 2] },
      { meeting, look: "plain", steps: [3] },
    ];
  });
  const proposed = meetingsOf([incoming]).flatMap((meeting): HowBlock[] => [
    { meeting, look: "proposed", steps: [2] },
    { meeting, look: "plain", steps: [3] },
  ]);
  return [...saved, ...proposed];
}

/** A sentence under the week, and the codes in it to set in mono (times and seat counts are not course codes). */
interface HowSentence {
  text: string;
  codes: string[];
}

/** The sentence under the week in each state; the page puts the conflict tag, P1 or a tick before it. */
export function howSentences(story: HowStory): Readonly<Record<Step, HowSentence>> {
  const { conflict, outgoing, incoming, incomingFirst, staying, otherClash, shelved } = story;
  const overlap = [clock(conflict.start), clock(conflict.end)];
  const time = timeRange(incomingFirst.start, incomingFirst.end);
  const days = meetingsOf([incoming]).map((meeting) => dayName(meeting.day)).join(" ");
  const seats = `${incoming.seats.enrolled}/${incoming.seats.capacity}`;
  return {
    1: {
      text: `${sectionName(conflict.first.section)} and ${sectionName(conflict.second.section)} overlap on ${dayName(conflict.day)}, ${overlap[0]} to ${overlap[1]}.`,
      codes: overlap,
    },
    2: {
      text:
        `Swap ${sectionName(outgoing)} for ${incoming.label}: ${days} ${time}. ` +
        `It is the only ${incoming.courseId} lecture that misses both ${sectionName(staying)} and ${sectionName(otherClash)}. ` +
        `It is full too (${seats}), so watch it.`,
      codes: [incoming.label, time, seats],
    },
    3: { text: `Applied to ${PLAN_NAME}. No conflicts. ${shelved.courseId} is online with no set time and stays on the shelf.`, codes: [] },
  };
}
