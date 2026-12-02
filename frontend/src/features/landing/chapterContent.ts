import { limits } from "@/content/limits";
import { formatCount } from "@/lib/format";
import { ASKED, CAPTURE } from "./snapshot";

/**
 * The chapters' words (DESIGN-SPEC i, the copy deck; FRONTEND-MAP 7), loaded with the chapters. Every
 * claim is one the fact-check allows; every number comes from the shared limits or the snapshot.
 */

export const FEATURES = {
  title: "Every course gets one row. This is CS 479’s.",
  intro: `Printed the way Courses prints it, from UW data captured ${CAPTURE.date}. The notes above and below it say what each column is for.`,
  keysAbove: [
    {
      column: "catalogue",
      name: "The catalogue",
      note: `${formatCount(CAPTURE.catalogueSize)} UW courses. Search by code, title or topic; filter by breadth, level, rating and whether it runs this term.`,
    },
    { column: "ratings", name: "UW Flow ratings", note: "Liked, easy and useful, with a word for what each number means. A dash where nobody has rated it." },
    { column: "summary", name: "One line per course", note: "Seats counted on the lectures, so an open test can’t make a full course look open." },
  ],
  keysBelow: [
    { column: "section", name: "Every section", note: "By type and number, as UW sends it. The tag’s corner repeats the type." },
    { column: "when", name: "When it meets", note: "Days and times as posted. Online sections say Online, not a made-up slot." },
    { column: "where", name: "What isn’t posted", note: `Rooms and instructors for ${CAPTURE.term} aren’t out yet, so the row says so.` },
    { column: "seats", name: "Seats", note: "From UW Open Data; at most about 2 minutes old when you open a course." },
    {
      column: "act",
      name: "Plan and watch",
      note: `Add a section to a schedule. Watch a full one: one email when a seat opens, ${limits.watchlistPerTerm} per term.`,
    },
  ],
} as const;

export const ADVISOR = {
  title: "The advisor reads the same rows.",
  body: "Ask anything: course comparisons, easy electives, prerequisite chains. Answers come from UW’s course catalogue, live class schedules, course outlines, and UW Flow reviews and ratings.",
  note: `${limits.chatMessagesPerThread} messages per chat thread. Replies arrive whole, with the lookups they used listed underneath.`,
} as const;

export const HOW = {
  title: "Schedule AI fixes conflict 01 on your week.",
  steps: [
    { name: "Ask", text: `Tell Schedule AI what is wrong with your week. Here: “${ASKED.scheduleAi}”` },
    { name: "Review", text: "It proposes a change, drawn on your week and listed with its reason. Nothing moves until you apply it." },
    { name: "Add to schedule", text: "Apply it. Conflicts are checked again, and the class numbers are ready for Quest." },
  ],
} as const;

export const REST = {
  title: "The rest, briefly.",
  rows: [
    {
      name: "Calendar export",
      text: "Download your schedule as a .ics file and import it into Google Calendar, Apple Calendar or Outlook.",
    },
    {
      name: "Walking times",
      text: `Walking times between back-to-back classes, with a warning when the walk is longer than the gap. ${CAPTURE.term} rooms aren’t posted yet, so every walk reads “? min” until UW posts them.`,
    },
    {
      name: "Conflict checks",
      text: "Sections that overlap sit side by side with a numbered tag, and the clash is written out with the day and the time.",
    },
    { name: "Several schedules", text: "Keep several versions per term and switch between them." },
  ],
} as const;

export const LIMITS = {
  title: "What’s free, and where it stops.",
  /** Each cap from the shared constants, which match the backend (LA-06). */
  rows: [
    { name: "Price", value: "$0", unit: "no ads, no paid tier", mono: true },
    { name: "Chat messages", value: String(limits.chatMessagesPerThread), unit: "per thread", mono: true },
    { name: "Schedule AI messages", value: String(limits.scheduleAiMessagesPerThread), unit: "per conversation", mono: true },
    { name: "Chat threads", value: String(limits.chatThreads), unit: "delete old ones anytime", mono: true },
    { name: "Schedule AI threads", value: String(limits.scheduleAiThreads), unit: null, mono: true },
    { name: "AI spending cap", value: `$${limits.aiSpendUsd.toFixed(2)}`, unit: "per account, lifetime", mono: true },
    { name: "Watchlist", value: String(limits.watchlistPerTerm), unit: "sections per term", mono: true },
    { name: "Schedules", value: "Unlimited", unit: "several versions per term", mono: false },
  ],
  footBefore: "The AI costs real money, so each account has a budget. The limits are the same for everyone. Hit one? Email",
  footAfter: "from your UW address.",
} as const;

export const ABOUT = {
  heading: "Who made it",
  paragraphs: [
    "The data you need to plan a term is scattered across Quest, UW Flow, RateMyProfessors and course outlines, and a general chatbot doesn’t have this term’s sections or seat counts.",
    "So I built a system that syncs UW’s course data every day, checks seats live, indexes it for semantic search, and powers an AI advisor you can give your transcript or degree audit to.",
    "It’s free, with no ads and no paid tier. I pay the AI bills; donations help. You still enrol on Quest. I can’t fix that part.",
  ],
  name: "Meet",
  role: "University of Waterloo student",
  support: "Buy me a coffee",
} as const;

export const ENDING = {
  title: "At the end of all this, you have seven numbers.",
  lede: "Five to add on Quest now. Two are full, so they wait on your watchlist until a seat opens.",
  addNow: "Add now",
  watching: "Watching",
  alertOn: "Alert on",
  watchFromProposal: "Watch it from P1",
  signIn: "Sign in with your UW email and a 6-digit code, no password.",
} as const;

export const FOOTER = {
  legal: "Not affiliated with the University of Waterloo. Data: UW Open Data API, UW Flow, RateMyProfessors. Enrolment still happens on Quest.",
} as const;
