import { describe, expect, it } from "vitest";
import { meetingPattern, seatSummary } from "./courseRow";
import { type PrintedSection, sectionByClass, sectionsOfCourse } from "./snapshot";

const withSeats = (section: PrintedSection, enrolled: number, capacity: number, status: PrintedSection["seats"]["status"]) => ({
  ...section,
  seats: { enrolled, capacity, status },
});

describe("seatSummary (DESIGN-SPEC e, Course row)", () => {
  it("counts the lectures, so CS 479's open test cannot make the course look open", () => {
    const sections = sectionsOfCourse("CS 479");
    expect(sections.some((section) => section.type === "TST" && section.seats.status !== "full")).toBe(true);
    expect(seatSummary(sections)).toEqual({ status: "full", words: "all 3 lectures" });
  });

  it("says how many lectures have room, and the best status among them", () => {
    const [first, second, third] = sectionsOfCourse("CS 479");
    if (first === undefined || second === undefined || third === undefined) throw new Error("CS 479 has three lectures.");
    expect(seatSummary([first, withSeats(second, 60, 68, "open"), third]).words).toBe("1 of 3 lectures");
    expect(seatSummary([withSeats(first, 62, 68, "nearlyFull"), second]).status).toBe("nearlyFull");
    expect(seatSummary(sectionsOfCourse("CS 341"))).toEqual({ status: "open", words: "4 of 4 lectures" });
  });

  it("has nothing to count without sections", () => {
    expect(seatSummary([])).toEqual({ status: "unknown", words: "no sections" });
  });
});

describe("meetingPattern (the course row’s hover payoff)", () => {
  it("says when each type meets, in words", () => {
    expect(meetingPattern(sectionsOfCourse("CS 479"))).toBe("Lectures Mon Wed, 10:00 to 17:20 · Test Tue 19:00–20:50");
    expect(meetingPattern(sectionsOfCourse("CS 341"))).toBe(
      "Lectures Tue Thu, 10:00 to 15:50 · Tutorials Fri, 10:30 to 15:20 · Test Mon 18:00–19:50",
    );
  });

  it("says when a type has no meeting time instead of inventing one", () => {
    expect(meetingPattern([sectionByClass(4904)])).toBe("Lecture, no meeting time");
  });
});
