import type { Weekday } from "@/domain/dayPattern";
import { type SeatStatus, seatStatus } from "@/domain/seats";

/**
 * What the landing page prints: real Winter 2027 sections, as UW's data came back from the live API
 * on 19 Nov 2026, and Plan A, the schedule the
 * design is drawn around. The page makes no API calls (LA-11), so this is a dated snapshot and says
 * so on the page: refresh it, and `CAPTURE`, together with the next term's data.
 *
 * Sections are kept the way the page prints them; snapshot.test.ts runs every captured section
 * through the data layer's own normaliser and compares. Only the sections the page prints or counts
 * are here.
 */

export const CAPTURE = {
  /** The term the snapshot is of, which is also the term the page's one action names. */
  term: "Winter 2027",
  date: "19 Nov 2026",
  /** Courses in the catalogue that day. */
  catalogueSize: 10_950,
} as const;

export type CourseCode = "CS 341" | "CS 479" | "MATH 135" | "ECON 101" | "BET 210";

/** The section types the snapshot holds. */
export type PrintedType = "LEC" | "TUT" | "TST";

/** A section as the page prints it. No Winter 2027 room or instructor is posted, so neither is here. */
export interface PrintedSection {
  classNumber: number;
  courseId: CourseCode;
  /** As UW sends it: "LEC 001". */
  label: string;
  type: PrintedType;
  days: readonly Weekday[];
  /** "HH:MM", 24-hour. Null for an online section with no meeting time, the only kind the capture has. */
  time: { start: string; end: string } | null;
  seats: { enrolled: number; capacity: number; status: SeatStatus };
}

const MON = 1;
const TUE = 2;
const WED = 3;
const THU = 4;
const FRI = 5;

type Meeting = readonly [days: readonly Weekday[], start: string, end: string];

function printed(
  classNumber: number,
  courseId: CourseCode,
  [type, number]: readonly [PrintedType, string],
  meeting: Meeting | "online",
  enrolled: number,
  capacity: number,
): PrintedSection {
  const section = { classNumber, courseId, label: `${type} ${number}`, type };
  const seats = { enrolled, capacity, status: seatStatus(enrolled, capacity) };
  if (meeting === "online") return { ...section, days: [], time: null, seats };
  const [days, start, end] = meeting;
  return { ...section, days, time: { start, end }, seats };
}

export const SECTIONS: readonly PrintedSection[] = [
  printed(5607, "CS 341", ["LEC", "001"], [[TUE, THU], "10:00", "11:20"], 73, 81),
  printed(5845, "CS 341", ["LEC", "002"], [[TUE, THU], "11:30", "12:50"], 69, 81),
  printed(5891, "CS 341", ["LEC", "003"], [[TUE, THU], "13:00", "14:20"], 57, 81),
  printed(5945, "CS 341", ["LEC", "004"], [[TUE, THU], "14:30", "15:50"], 70, 81),
  printed(5912, "CS 341", ["TST", "201"], [[MON], "18:00", "19:50"], 269, 360),
  printed(5997, "CS 341", ["TUT", "101"], [[FRI], "10:30", "11:20"], 69, 90),
  printed(5998, "CS 341", ["TUT", "102"], [[FRI], "11:30", "12:20"], 67, 90),
  printed(5999, "CS 341", ["TUT", "103"], [[FRI], "13:30", "14:20"], 65, 90),
  printed(6000, "CS 341", ["TUT", "104"], [[FRI], "14:30", "15:20"], 68, 90),
  printed(6073, "CS 479", ["LEC", "001"], [[MON, WED], "10:00", "11:20"], 68, 68),
  printed(6237, "CS 479", ["LEC", "002"], [[MON, WED], "14:30", "15:50"], 68, 68),
  printed(8503, "CS 479", ["LEC", "003"], [[MON, WED], "16:00", "17:20"], 67, 67),
  printed(6298, "CS 479", ["TST", "101"], [[TUE], "19:00", "20:50"], 203, 210),
  printed(5646, "MATH 135", ["LEC", "001"], [[MON, WED, FRI], "13:30", "14:20"], 21, 100),
  printed(6247, "MATH 135", ["TUT", "101"], [[MON], "16:00", "17:20"], 21, 100),
  printed(3105, "ECON 101", ["LEC", "002"], [[MON, WED], "14:30", "15:50"], 147, 250),
  printed(4904, "BET 210", ["LEC", "081"], "online", 250, 250),
];

/** The section with this class number. Throws for one the snapshot does not hold: a typo, not a state. */
export function sectionByClass(classNumber: number): PrintedSection {
  const section = SECTIONS.find((candidate) => candidate.classNumber === classNumber);
  if (section === undefined) throw new Error(`The landing snapshot has no class ${classNumber}.`);
  return section;
}

export function sectionsOfCourse(courseId: CourseCode): PrintedSection[] {
  return SECTIONS.filter((section) => section.courseId === courseId);
}

/** Course colour slots, in the order the courses were added to Plan A (DESIGN-SPEC b.2). */
export type CourseSlot = "c1" | "c2" | "c3" | "c4" | "c5";

export const COURSE_SLOT: Readonly<Record<CourseCode, CourseSlot>> = {
  "CS 341": "c1",
  "CS 479": "c2",
  "MATH 135": "c3",
  "ECON 101": "c4",
  "BET 210": "c5",
};

export const PLAN_NAME = "Plan A";

/**
 * Plan A as saved: CS 479 LEC 003 clashes with the MATH 135 tutorial on Mondays. How it works shows
 * Schedule AI fixing that with one swap; the hero and the ending show the plan after it.
 */
const PLAN_A_SAVED = [5607, 5997, 8503, 5646, 6247, 3105, 4904] as const;

/** P1: the one change Schedule AI proposes. Both lectures are full, which is why the ending watches LEC 001. */
export const SWAP = { from: 8503, to: 6073 } as const;

/** BET 210 LEC 081: on the watchlist with its alert on (fixtures/authed/watchlist.json). */
export const WATCHED = 4904;

export const planBeforeSwap = (): PrintedSection[] => PLAN_A_SAVED.map(sectionByClass);

export const planAfterSwap = (): PrintedSection[] =>
  PLAN_A_SAVED.map((classNumber) => sectionByClass(classNumber === SWAP.from ? SWAP.to : classNumber));

/** The CS 479 row of the Courses page, as the catalogue had it that day. */
export const CS479 = {
  courseId: "CS 479",
  title: "Neural Networks",
  /** The catalogue's description opens with these sentences; the row shows one line of it. */
  description:
    "An introduction to neural network methods, with some discussion of their relation to neuroscience. Simple neuron models and networks of neurons.",
  ratings: { liked: 3.7, easy: 2.9, useful: 3.5 },
  reviews: 15,
} as const;

export const CS341_TITLE = "Algorithms";

/**
 * The questions the two printed conversations start with, after the threads the design was drawn
 * from (fixtures/authed/). Each is worded a little differently from its thread: a production bundle
 * may not carry a demo fixture's text (check:no-demo).
 */
export const ASKED = {
  advisor: "I need to take CS 341 next term. Which lectures still have space?",
  scheduleAi: "Can you fix the conflict between my CS 479 lecture and my MATH 135 tutorial?",
} as const;
