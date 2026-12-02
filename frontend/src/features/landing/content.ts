import { CAPTURE, PLAN_NAME, sectionByClass, SWAP, WATCHED } from "./snapshot";
import { sectionName } from "./week";

/**
 * The words of the first screen and the ones the footer shares with it (DESIGN-SPEC i, the copy deck;
 * FRONTEND-MAP 7). The chapters' words are in chapterContent.ts, which loads with the chapters. Every
 * claim is one the fact-check allows; sentences that print the snapshot's codes are built from it.
 */

/** The page's one action, wherever it appears: the snapshot's term ("Plan Winter 2027"). */
export const ACTION_LABEL = `Plan ${CAPTURE.term}`;

export const WAY_IN_LABEL = { signedOut: "Sign in", signedIn: "Go to app" } as const;

/** The four chapters the hero's index and the footer link to (LA-03). */
export const CHAPTERS = [
  { id: "features", index: "One course, one row", footer: "Features" },
  { id: "how-it-works", index: "Fixing conflict 01", footer: "How it works" },
  { id: "limits", index: "What’s free", footer: "Limits" },
  { id: "about", index: "Who made it", footer: "About" },
] as const;

export const HERO = {
  title: ["Goodbye,", "Quest."],
  aside: "you still enrol there, sorry",
  lede: "Search UW courses, check seat counts, read UW Flow reviews where there are some, and lay out your week. Then take the class numbers to Quest.",
  indexLabel: "On this page",
  // The non-breaking hyphen keeps "6-digit" on one line in the narrow side column.
  facts: [
    ["Cost", "Free. No ads, no paid tier."],
    ["Sign-in", "Your UW email and a 6‑digit code."],
    ["For", "University of Waterloo students."],
    ["Made by", "One Waterloo student."],
  ],
  shelfLabel: "No set time",
  caption:
    `The week is ${PLAN_NAME}, a real ${CAPTURE.term} schedule, after the one swap shown below. Two of its sections are full: ` +
    `${sectionName(sectionByClass(SWAP.to))}, which the swap says to watch, and ${sectionName(sectionByClass(WATCHED))}, already watched. ` +
    `UW data captured ${CAPTURE.date}. This page doesn’t update. The app does.`,
} as const;
