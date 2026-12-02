import { describe, expect, it } from "vitest";
import { professorDetailResponseSchema } from "@/api/schemas/professors";
import trevorBrownJson from "@/demo/fixtures/public/professor-7243-trevor-brown.json";
import unknownJson from "@/demo/fixtures/public/professor-11983-unknown.json";
import { normalizeProfessor, type Professor } from "@/domain/professor";
import { toActivePlan } from "@/features/course-kit";
import { PLAN_A_CLASS_NUMBERS, schedule } from "@/features/course-kit/testing/sections";
import { coursesNote, likedWords, missingSourceSentence, PLACEHOLDER_NOTE, ratingsNote, reviewComments, reviewsNote, whoIs } from "./copy";
import { formatPercent, readDifficulty, readProfessorRating } from "./ratings";
import { isPlainClick } from "./clicks";
import { chapterAt, isScrolledToEnd } from "./reading";
import { chaptersOf, hasRmpRatings, hasUwFlowRatings, headlines, plannedCourse } from "./summary";

const trevor = normalizeProfessor(professorDetailResponseSchema.parse(trevorBrownJson));
const unknown = normalizeProfessor(professorDetailResponseSchema.parse(unknownJson));

/** Trevor Brown with some of his figures taken away. */
function trevorWith(changes: Partial<Professor>): Professor {
  return { ...trevor, ...changes };
}

const noRmp = { rating: null, difficulty: null, wouldTakeAgainPercent: null };
const noUwFlow = { liked: null, clear: null, engaging: null };

describe("readProfessorRating (BUG-39, BUG-62: each figure on its own scale, with a word)", () => {
  it.each([
    ["liked", 4.3, "4.3", "Well liked", 3],
    ["liked", 3.2, "3.2", "Mixed", 2],
    ["liked", 2.5, "2.5", "Not well liked", 1],
    ["clear", 4.5, "4.5", "Clear", 3],
    ["clear", 3.9, "3.9", "Mostly clear", 2],
    ["clear", 1.3, "1.3", "Hard to follow", 1],
    ["engaging", 4.2, "4.2", "Engaging", 3],
    ["engaging", 3, "3.0", "Somewhat engaging", 2],
    ["engaging", 2.7, "2.7", "Not engaging", 1],
    ["rmpRating", 4.4, "4.4", "Well rated", 3],
    ["rmpRating", 3.5, "3.5", "Mixed", 2],
    ["rmpRating", 2.4, "2.4", "Poorly rated", 1],
  ] as const)("%s %s reads %s, %s, %i slots", (kind, value, text, word, slots) => {
    expect(readProfessorRating(kind, value)).toMatchObject({ text, word, slots });
  });

  it("decides the word from the number as printed, so 3.96 reads 4.0 and the top level", () => {
    expect(readProfessorRating("liked", 3.96)).toMatchObject({ text: "4.0", word: "Well liked", level: "good" });
  });

  it("reads 0 and null as no rating, as the backend means them", () => {
    expect(readProfessorRating("liked", 0)).toBeNull();
    expect(readProfessorRating("rmpRating", null)).toBeNull();
  });
});

describe("readDifficulty (PR-06: higher is harder, not better)", () => {
  it.each([
    [4.0, "4.0", "On the hard side"],
    [3.4, "3.4", "Manageable"],
    [2.3, "2.3", "On the easy side"],
  ])("%s reads %s, %s", (value, text, word) => {
    expect(readDifficulty(value)).toEqual({ value, text, word });
  });

  it("has no difficulty for null or 0", () => {
    expect(readDifficulty(null)).toBeNull();
    expect(readDifficulty(0)).toBeNull();
  });
});

describe("formatPercent", () => {
  it("rounds to a whole percent", () => {
    expect(formatPercent(85.7)).toBe("86%");
    expect(formatPercent(100)).toBe("100%");
  });
});

describe("which sources have ratings (PR-05)", () => {
  it("counts UW Flow when any of liked, clear or engaging is there", () => {
    expect(hasUwFlowRatings(trevor)).toBe(true);
    expect(hasUwFlowRatings(trevorWith({ ratings: { liked: null, clear: null, engaging: 4.2 } }))).toBe(true);
    expect(hasUwFlowRatings(trevorWith({ ratings: noUwFlow }))).toBe(false);
  });

  it("counts RateMyProfessors when its rating or difficulty is there, not for 'would take again' alone", () => {
    expect(hasRmpRatings(trevor)).toBe(true);
    expect(hasRmpRatings(trevorWith({ rmp: { rating: null, difficulty: 3.1, wouldTakeAgainPercent: null } }))).toBe(true);
    expect(hasRmpRatings(trevorWith({ rmp: { rating: null, difficulty: null, wouldTakeAgainPercent: 80 } }))).toBe(false);
  });
});

describe("headlines (PR-04: the counts only when above 0)", () => {
  it("prints Liked on UW Flow and the RateMyProfessors rating, each with its count", () => {
    expect(headlines(trevor)).toEqual([
      { kind: "figure", source: "UW Flow", text: "4.3", label: "Liked on UW Flow", count: 21 },
      { kind: "figure", source: "RateMyProfessors", text: "4.4", label: "On RateMyProfessors", count: 7 },
    ]);
  });

  it("falls back to UW Flow’s first figure there is when Liked is missing", () => {
    const [flow] = headlines(trevorWith({ ratings: { liked: null, clear: 4.5, engaging: 4.2 } }));
    expect(flow).toMatchObject({ kind: "figure", text: "4.5", label: "Clear on UW Flow" });
  });

  it("leaves a count of 0, or none, out", () => {
    const [flow, rmp] = headlines(trevorWith({ uwflowCount: 0, rmpRatingCount: null }));
    expect(flow).toMatchObject({ count: null });
    expect(rmp).toMatchObject({ count: null });
  });

  it("says in words when a source has nothing, and when RateMyProfessors has a difficulty but no rating", () => {
    expect(headlines(trevorWith({ ratings: noUwFlow, rmp: noRmp }))).toEqual([
      { kind: "none", source: "UW Flow", sentence: "No ratings there yet." },
      { kind: "none", source: "RateMyProfessors", sentence: "No ratings there yet." },
    ]);
    const [, rmp] = headlines(trevorWith({ rmp: { rating: null, difficulty: 3.1, wouldTakeAgainPercent: null } }));
    expect(rmp).toEqual({ kind: "none", source: "RateMyProfessors", sentence: "No overall rating there yet." });
  });
});

describe("chaptersOf (map 5.10: chapters with nothing to show are left out)", () => {
  it("lists ratings, courses and reviews, with counts", () => {
    expect(chaptersOf(trevor)).toEqual([
      { id: "ratings", label: "Ratings" },
      { id: "taught", label: "Courses", count: 3 },
      { id: "reviews", label: "Reviews", count: 5 },
    ]);
  });

  it("keeps Ratings while one source has ratings, and leaves out what is empty (PR-07, PR-08)", () => {
    expect(chaptersOf(trevorWith({ rmp: noRmp, courses: [], reviews: [] })).map((chapter) => chapter.id)).toEqual(["ratings"]);
    expect(chaptersOf(trevorWith({ ratings: noUwFlow, rmp: noRmp }))).toEqual([
      { id: "taught", label: "Courses", count: 3 },
      { id: "reviews", label: "Reviews", count: 5 },
    ]);
    expect(chaptersOf(trevorWith({ ratings: noUwFlow, rmp: noRmp, courses: [], reviews: [] }))).toEqual([]);
  });
});

describe("plannedCourse (the courses chapter’s In Plan A)", () => {
  // The design's Plan A, from the captured Winter 2027 sections; CS 341 was the first course added.
  const plan = toActivePlan(schedule(412, "Plan A", PLAN_A_CLASS_NUMBERS));

  it("names the schedule, the course’s colour and its sections in UW’s order and form", () => {
    expect(plannedCourse(plan, "CS 341")).toEqual({ scheduleName: "Plan A", slot: 1, sections: ["LEC 001", "TUT 101"] });
    // Added the other way round, the sections still read in UW's order.
    const reversed = toActivePlan(schedule(418, "Backup", [...PLAN_A_CLASS_NUMBERS].reverse()));
    expect(plannedCourse(reversed, "CS 341")?.sections).toEqual(["LEC 001", "TUT 101"]);
  });

  it("is null for a course not in the plan, and with no plan", () => {
    expect(plannedCourse(plan, "CS 798")).toBeNull();
    expect(plannedCourse(null, "CS 341")).toBeNull();
  });
});

describe("whoIs (a professor named 'Unknown' is not shown as a person)", () => {
  it("names a person by name and first name", () => {
    expect(whoIs(trevor)).toEqual({ isPlaceholder: false, heading: "Trevor Brown", inSentence: "Trevor Brown", firstName: "Trevor" });
  });

  it("calls UW Flow’s catch-all entry what it is", () => {
    expect(whoIs(unknown)).toEqual({ isPlaceholder: true, heading: "Unnamed professor", inSentence: "this entry" });
    expect(PLACEHOLDER_NOTE).toContain("not one person’s");
  });
});

describe("the chapters' notes", () => {
  const who = whoIs(trevor);

  it("says how many sources the ratings come from", () => {
    expect(ratingsNote(true, true)).toMatch(/^Two sources, each out of 5\./);
    expect(ratingsNote(true, false)).toMatch(/^One source: UW Flow/);
    expect(ratingsNote(false, true)).toMatch(/^One source: RateMyProfessors/);
  });

  it("says which source is missing and that the page shows the other", () => {
    expect(missingSourceSentence("RateMyProfessors", whoIs({ name: "Armin Jamshidpey", isPlaceholder: false }))).toBe(
      "No ratings for Armin Jamshidpey there yet, so this page shows UW Flow only.",
    );
    expect(missingSourceSentence("UW Flow", who)).toBe("No UW Flow ratings for Trevor Brown yet, so this page shows RateMyProfessors only.");
  });

  it("says the courses are not the term’s timetable, naming the term by its label", () => {
    expect(coursesNote(who, "Winter 2027")).toBe(
      "Courses Trevor Brown has UW Flow reviews for. Not a Winter 2027 timetable: instructors for Winter 2027 are not posted yet.",
    );
    expect(coursesNote(whoIs(unknown), "Winter 2027")).toMatch(/^Courses with UW Flow reviews that name no professor\./);
  });

  it("says whom the reviews are about, and the 0 to 4 scale of their scores", () => {
    expect(reviewsNote(who, [{ professorComment: "Clear." }])).toBe(
      "What students wrote about Trevor. Clear and Engaging are the reviewer’s own scores, from 0 to 4.",
    );
    expect(reviewsNote(who, [{ professorComment: "Clear." }, { professorComment: null }])).toBe(
      "What students wrote about Trevor, or about the course when they said nothing about the professor. Clear and Engaging are the reviewer’s own scores, from 0 to 4.",
    );
    expect(reviewsNote(whoIs(unknown), [])).toMatch(/^What students wrote in reviews that name no professor\./);
  });
});

describe("a review’s words (PR-08, PR-09)", () => {
  it("writes the liked flag as words, never as a score", () => {
    expect(likedWords(true)).toBe("Liked the course");
    expect(likedWords(false)).toBe("Didn’t like the course");
    expect(likedWords(null)).toBeNull();
  });

  it("leads with the professor comment, then the course comment; the course comment alone when that is all", () => {
    expect(reviewComments({ professorComment: "Great prof.", courseComment: "Hard course." })).toEqual({ main: "Great prof.", onTheCourse: "Hard course." });
    expect(reviewComments({ professorComment: null, courseComment: "Hard course." })).toEqual({ main: "Hard course.", onTheCourse: null });
    expect(reviewComments({ professorComment: "Great prof.", courseComment: null })).toEqual({ main: "Great prof.", onTheCourse: null });
  });
});

describe("chapterAt (the anchor strip follows the reader)", () => {
  const tops = (ratings: number, taught: number, reviews: number) => [
    { id: "ratings" as const, top: ratings },
    { id: "taught" as const, top: taught },
    { id: "reviews" as const, top: reviews },
  ];

  it("marks the first chapter until one reaches the line under the strip", () => {
    expect(chapterAt(tops(320, 700, 1100), 116, false)).toBe("ratings");
  });

  it("marks the last chapter whose top has reached the line", () => {
    expect(chapterAt(tops(-400, 116, 500), 116, false)).toBe("taught");
    expect(chapterAt(tops(-900, -300, 40), 116, false)).toBe("reviews");
  });

  it("marks the last chapter at the end of the page, even when it is too short to reach the line", () => {
    expect(chapterAt(tops(-900, -300, 400), 116, true)).toBe("reviews");
  });

  it("marks nothing when there are no chapters", () => {
    expect(chapterAt([], 116, false)).toBeNull();
  });
});

describe("isScrolledToEnd (the strip’s last chapter)", () => {
  it.each([
    ["at the end", true, 1200, 2000, 800],
    ["within a fractional pixel of the end", true, 1198.5, 2000, 800],
    ["2px short of the end", false, 1198, 2000, 800],
    ["part of the way down", false, 600, 2000, 800],
    ["at the top", false, 0, 2000, 800],
    ["on a page too short to scroll", false, 0, 800, 800],
  ])("%s: %s", (_case, expected, scrollTop, scrollHeight, clientHeight) => {
    expect(isScrolledToEnd({ scrollTop, scrollHeight, clientHeight })).toBe(expected);
  });
});

describe("isPlainClick (a modified click opens a tab, and is the browser’s)", () => {
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

  it("takes a plain left click", () => {
    expect(isPlainClick(click)).toBe(true);
  });

  it.each([
    ["a middle click", { button: 1 }],
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
  ])("leaves %s to the browser", (_case, change) => {
    expect(isPlainClick({ ...click, ...change })).toBe(false);
  });
});
