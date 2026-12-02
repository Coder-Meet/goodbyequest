import type { Professor } from "@/domain/professor";
import type { ProfessorReview } from "@/domain/reviews";
import type { RatingSource } from "./summary";

/**
 * Who the page is about, as its sentences name them. UW Flow files the reviews that name nobody
 * under a professor called "Unknown"; that entry is not a person, so the page never prints it as one.
 */
export type Who =
  | {
      isPlaceholder: false;
      /** The page's heading: "Trevor Brown". */
      heading: string;
      /** Inside a sentence: "Trevor Brown". */
      inSentence: string;
      /** "Trevor". */
      firstName: string;
    }
  | {
      /** UW Flow's catch-all entry. */
      isPlaceholder: true;
      heading: "Unnamed professor";
      inSentence: "this entry";
    };

export function whoIs(professor: Pick<Professor, "name" | "isPlaceholder">): Who {
  if (professor.isPlaceholder) return { isPlaceholder: true, heading: "Unnamed professor", inSentence: "this entry" };
  return { isPlaceholder: false, heading: professor.name, inSentence: professor.name, firstName: professor.name.split(/\s+/)[0] ?? professor.name };
}

/** Printed under the heading of UW Flow's catch-all entry, in place of a department. */
export const PLACEHOLDER_NOTE = "UW Flow files reviews that name no professor under this entry, so its figures are not one person’s.";

/** In place of the chapters when the professor has no ratings, courses or reviews on either site. */
export function nothingYetSentence(who: Who): string {
  return `UW Flow and RateMyProfessors have no ratings, courses or reviews for ${who.inSentence} yet.`;
}

/** The ratings chapter's margin note: how many sources it has and what the words mean. */
export function ratingsNote(hasUwFlow: boolean, hasRmp: boolean): string {
  if (hasUwFlow && hasRmp) {
    return "Two sources, each out of 5. UW Flow’s come from its reviews; RateMyProfessors counts its own. The word says where a figure sits.";
  }
  if (hasUwFlow) return "One source: UW Flow, out of 5, from its reviews. The word says where a figure sits.";
  return "One source: RateMyProfessors, out of 5. The word says where a figure sits.";
}

/** The sentence in place of a source that has no ratings for this professor. */
export function missingSourceSentence(source: RatingSource, who: Who): string {
  return source === "RateMyProfessors"
    ? `No ratings for ${who.inSentence} there yet, so this page shows UW Flow only.`
    : `No UW Flow ratings for ${who.inSentence} yet, so this page shows RateMyProfessors only.`;
}

/**
 * The courses chapter's note. The list is where the professor has UW Flow reviews, not what they
 * teach in the selected term: UW has not posted that term's instructors.
 */
export function coursesNote(who: Who, termLabel: string): string {
  const what = who.isPlaceholder ? "Courses with UW Flow reviews that name no professor." : `Courses ${who.inSentence} has UW Flow reviews for.`;
  return `${what} Not a ${termLabel} timetable: instructors for ${termLabel} are not posted yet.`;
}

/** The reviews chapter's note: whom the reviews are about, and the scale of their scores. */
export function reviewsNote(who: Who, reviews: readonly Pick<ProfessorReview, "professorComment">[]): string {
  const scale = "Clear and Engaging are the reviewer’s own scores, from 0 to 4.";
  if (who.isPlaceholder) return `What students wrote in reviews that name no professor. ${scale}`;
  const aboutTheCourse = reviews.some((review) => review.professorComment === null)
    ? ", or about the course when they said nothing about the professor"
    : "";
  return `What students wrote about ${who.firstName}${aboutTheCourse}. ${scale}`;
}

/** The review's liked flag in words: it is a yes or no, never a score (PR-09). */
export function likedWords(liked: boolean | null): string | null {
  if (liked === null) return null;
  return liked ? "Liked the course" : "Didn’t like the course";
}

interface ReviewComments {
  /** What the student said about the professor, or about the course when they said nothing about the professor (PR-08). */
  main: string | null;
  /** The comment on the course, printed second when there is one on the professor too. */
  onTheCourse: string | null;
}

export function reviewComments(review: Pick<ProfessorReview, "professorComment" | "courseComment">): ReviewComments {
  if (review.professorComment !== null) return { main: review.professorComment, onTheCourse: review.courseComment };
  return { main: review.courseComment, onTheCourse: null };
}
