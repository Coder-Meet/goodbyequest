import { routes } from "@/app/routes";
import { limits } from "@/content/limits";
import { formatCount } from "@/lib/format";

/**
 * The six cards of the tour (TO-02, DESIGN-SPEC f "tour", copy deck i). Each card says what one part
 * of the app is for; from the second card on, the tour opens that page behind the card and rings
 * its link in the navigation (TO-03).
 */

/** What the cards may say about the app as it is now. An unknown value leaves its words out. */
export interface TourFacts {
  /** The term the student has selected ("Winter 2027"), once the terms have loaded. */
  selectedTerm: string | null;
  /** The label of every active term, newest first. Empty until the terms have loaded. */
  postedTerms: readonly string[];
  /** How many courses the catalogue holds, once a search has said. */
  courseCount: number | null;
  /** Whether the Schedule page offers Schedule AI (`flags.scheduleAi`). */
  scheduleAi: boolean;
}

interface TourFact {
  /** Printed as a mono caps key. */
  label: string;
  text: string;
}

export interface TourStep {
  title: string;
  /** The page the card describes, opened behind it. The first card is about the whole app and opens none. */
  destination: string | null;
  body: string;
  /** One printed fact under the paragraph, when there is one to state. */
  fact: TourFact | null;
}

interface StepDefinition {
  title: string;
  destination: string | null;
  copy: (facts: TourFacts) => { body: string; fact: TourFact | null };
}

const money = (dollars: number) => `$${dollars.toFixed(2)}`;

/** "Winter 2027", "Winter 2027 and Spring 2027", "Winter 2027, Spring 2027 and Fall 2027". */
function listLabels(labels: readonly string[]): string {
  return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1) ?? ""}`;
}

function postedTermsFact(postedTerms: readonly string[]): TourFact | null {
  if (postedTerms.length === 0) return null;
  const text = postedTerms.length === 1 ? `${listLabels(postedTerms)} is the only term posted right now.` : `Posted right now: ${listLabels(postedTerms)}.`;
  return { label: "Term", text };
}

const STEPS: readonly StepDefinition[] = [
  {
    title: "Plan here, enrol on Quest",
    destination: null,
    copy: ({ selectedTerm }) => ({
      body: `Plan your ${selectedTerm === null ? "" : `${selectedTerm} `}term here: ask about courses, lay out your week, and watch full sections. You still enrol on Quest; this is where you plan.`,
      fact: { label: "Length", text: "Six cards. Skip any time; Settings can replay the tour." },
    }),
  },
  {
    title: "AI course advisor",
    destination: routes.chat(),
    copy: () => ({
      body: "Ask anything about courses, professors, prerequisites or breadth requirements. Answers come from UW’s course catalogue, live class schedules, course outlines, and UW Flow reviews and ratings.",
      fact: {
        label: "Limits",
        text: `${limits.chatMessagesPerThread} messages per thread, ${limits.chatThreads} threads, a ${money(limits.aiSpendUsd)} AI budget per account.`,
      },
    }),
  },
  {
    title: "Schedule builder",
    destination: routes.schedule(),
    copy: ({ scheduleAi }) => ({
      body: scheduleAi
        ? "Lay out your week, let Schedule AI propose changes for you to approve, export to your calendar, and see walking times between back-to-back classes."
        : "Lay out your week, export it to your calendar, and see walking times between back-to-back classes.",
      // Not "not posted for Winter 2027 yet": the card has to stay true once UW posts the rooms.
      fact: { label: "Rooms", text: "Until UW posts rooms, walks show “? min”." },
    }),
  },
  {
    title: "Course explorer",
    destination: routes.courses(),
    copy: ({ courseCount }) => ({
      body: `Search ${courseCount === null ? "UW’s" : formatCount(courseCount)} courses by keyword and filter by rating, level and breadth category. Seat counts included.`,
      fact: { label: "Seats", text: "At most about 2 minutes old when you open a course." },
    }),
  },
  {
    title: "Watchlist and alerts",
    destination: routes.watchlist(),
    copy: () => ({
      body: "Track full sections and switch on an email alert for when a spot opens.",
      fact: { label: "Limits", text: `${limits.watchlistPerTerm} sections per term. One email per alert.` },
    }),
  },
  {
    title: "Terms",
    destination: routes.settings(),
    copy: ({ postedTerms }) => ({
      body: `${postedTerms[0] === undefined ? "" : `${postedTerms[0]} course data is available. `}Switch terms anytime from the term menu or Settings.`,
      fact: postedTermsFact(postedTerms),
    }),
  },
];

function definition(step: number): StepDefinition {
  const found = STEPS[step];
  if (found === undefined) throw new RangeError(`The tour has no step ${step}.`);
  return found;
}

/** The card for a step, 0 to 5. */
export function tourStep(step: number, facts: TourFacts): TourStep {
  const { title, destination, copy } = definition(step);
  return { title, destination, ...copy(facts) };
}

/** The page a step opens behind its card, or null for the first card. */
export function stepDestination(step: number): string | null {
  return definition(step).destination;
}

/** The course explorer's card, whose copy counts the catalogue. */
export const COURSE_EXPLORER_STEP = STEPS.findIndex((step) => step.destination === routes.courses());

/** Every page the tour opens, in order. */
export const tourDestinations: readonly string[] = STEPS.flatMap((step) => (step.destination === null ? [] : [step.destination]));
