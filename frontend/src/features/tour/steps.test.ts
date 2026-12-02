import { describe, expect, it } from "vitest";
import { limits } from "@/content/limits";
import { COURSE_EXPLORER_STEP, stepDestination, tourDestinations, type TourFacts, tourStep } from "./steps";
import { LAST_STEP, TOUR_STEP_COUNT } from "./tourLength";

const FACTS: TourFacts = {
  selectedTerm: "Winter 2027",
  postedTerms: ["Winter 2027"],
  courseCount: 10950,
  scheduleAi: true,
};

const allCards = (facts: TourFacts) => Array.from({ length: TOUR_STEP_COUNT }, (_, step) => tourStep(step, facts));

describe("the six cards (TO-02, TO-03)", () => {
  it("are six, in the design’s order, each titled for what it shows", () => {
    expect(TOUR_STEP_COUNT).toBe(6);
    expect(LAST_STEP).toBe(5);
    expect(allCards(FACTS).map((card) => card.title)).toEqual([
      "Plan here, enrol on Quest",
      "AI course advisor",
      "Schedule builder",
      "Course explorer",
      "Watchlist and alerts",
      "Terms",
    ]);
  });

  it("open nothing on the first card, then AI Chat, Schedule, Courses, Watchlist and Settings", () => {
    expect(allCards(FACTS).map((card) => card.destination)).toEqual([
      null,
      "/app/chat",
      "/app/schedule",
      "/app/courses",
      "/app/watchlist",
      "/app/settings",
    ]);
    expect(Array.from({ length: TOUR_STEP_COUNT }, (_, step) => stepDestination(step))).toEqual(allCards(FACTS).map((card) => card.destination));
    expect(tourDestinations).toEqual(["/app/chat", "/app/schedule", "/app/courses", "/app/watchlist", "/app/settings"]);
    expect(COURSE_EXPLORER_STEP).toBe(3);
  });

  it("refuses a step the tour does not have, rather than drawing an empty card", () => {
    expect(() => tourStep(6, FACTS)).toThrow(RangeError);
    expect(() => tourStep(2.5, FACTS)).toThrow(RangeError);
    expect(() => stepDestination(-1)).toThrow(RangeError);
  });

  it("each print one fact with its key", () => {
    expect(allCards(FACTS).map((card) => card.fact?.label)).toEqual(["Length", "Limits", "Rooms", "Seats", "Limits", "Term"]);
  });
});

describe("the copy (TO-16, map section 7)", () => {
  it("names the selected term on the first card, and leaves it out before the terms have loaded", () => {
    expect(tourStep(0, FACTS).body).toBe(
      "Plan your Winter 2027 term here: ask about courses, lay out your week, and watch full sections. You still enrol on Quest; this is where you plan.",
    );
    expect(tourStep(0, { ...FACTS, selectedTerm: null }).body).toMatch(/^Plan your term here: ask about courses/);
  });

  it("states the limits from the shared constants", () => {
    expect(tourStep(1, FACTS).fact?.text).toBe(
      `${limits.chatMessagesPerThread} messages per thread, ${limits.chatThreads} threads, a $5.00 AI budget per account.`,
    );
    expect(tourStep(4, FACTS).fact?.text).toBe(`${limits.watchlistPerTerm} sections per term. One email per alert.`);
  });

  it("mentions Schedule AI only while the Schedule page offers it", () => {
    expect(tourStep(2, FACTS).body).toContain("let Schedule AI propose changes for you to approve");
    expect(tourStep(2, { ...FACTS, scheduleAi: false }).body).toBe(
      "Lay out your week, export it to your calendar, and see walking times between back-to-back classes.",
    );
  });

  it("says how rooms show without claiming whether a term’s rooms are posted yet", () => {
    expect(tourStep(2, FACTS).fact).toEqual({ label: "Rooms", text: "Until UW posts rooms, walks show “? min”." });
  });

  it("counts the live catalogue (T4), and makes no number up before it is known", () => {
    expect(tourStep(3, FACTS).body).toBe(
      "Search 10,950 courses by keyword and filter by rating, level and breadth category. Seat counts included.",
    );
    expect(tourStep(3, { ...FACTS, courseCount: null }).body).toBe(
      "Search UW’s courses by keyword and filter by rating, level and breadth category. Seat counts included.",
    );
  });

  it("describes alerts as opt-in, per section (T5)", () => {
    expect(tourStep(4, FACTS).body).toBe("Track full sections and switch on an email alert for when a spot opens.");
  });

  it("names the newest posted term on the last card (T6), and the only one as the only one", () => {
    expect(tourStep(5, FACTS)).toMatchObject({
      body: "Winter 2027 course data is available. Switch terms anytime from the term menu or Settings.",
      fact: { label: "Term", text: "Winter 2027 is the only term posted right now." },
    });
    const three = tourStep(5, { ...FACTS, postedTerms: ["Fall 2027", "Spring 2027", "Winter 2027"] });
    expect(three.body).toMatch(/^Fall 2027 course data is available\./);
    expect(three.fact?.text).toBe("Posted right now: Fall 2027, Spring 2027 and Winter 2027.");
    expect(tourStep(5, { ...FACTS, postedTerms: ["Spring 2027", "Winter 2027"] }).fact?.text).toBe(
      "Posted right now: Spring 2027 and Winter 2027.",
    );
  });

  it("states no term before the terms have loaded", () => {
    expect(tourStep(5, { ...FACTS, postedTerms: [] })).toMatchObject({
      body: "Switch terms anytime from the term menu or Settings.",
      fact: null,
    });
  });

  it("ships none of the old tour’s false or stale claims, and no exclamation marks", () => {
    const text = allCards(FACTS)
      .flatMap((card) => [card.title, card.body, card.fact?.text ?? ""])
      .join("\n");
    for (const stale of ["CourseMatch", "Summer", "6,000", "topic", "professor.", "the moment", "Never miss", "Live seat", "!"]) {
      expect(text).not.toContain(stale);
    }
  });
});
