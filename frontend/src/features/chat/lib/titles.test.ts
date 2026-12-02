import { describe, expect, it } from "vitest";
import { displayTitle, formatDayDate, matchesSearch, newThreadTitle, TITLE_LENGTH } from "./titles";

describe("newThreadTitle (CH-11, CH-12, BUG-67)", () => {
  it("keeps a short message as it is, with no ellipsis", () => {
    expect(newThreadTitle("Hi", [])).toBe("Hi");
  });

  it("keeps a message of exactly 40 characters whole", () => {
    const forty = "x".repeat(TITLE_LENGTH);
    expect(newThreadTitle(forty, [])).toBe(forty);
  });

  it("cuts a longer message at 40 characters and ends it in one ellipsis", () => {
    expect(newThreadTitle("I need to take CS 341 next term. Which lecture sections still have space?", [])).toBe(
      "I need to take CS 341 next term. Which l…",
    );
  });

  it("puts the message on one line and drops the space before the ellipsis", () => {
    expect(newThreadTitle("  Compare CS 341\n\nwith CS 350 for workload please  ", [])).toBe("Compare CS 341 with CS 350 for workload…");
  });

  it("titles a message with only files by its first file", () => {
    expect(newThreadTitle("   ", ["degree-audit.pdf", "transcript.png"])).toBe("Attachment: degree-audit.pdf");
  });
});

describe("displayTitle (CH-27)", () => {
  const nov17 = new Date(2026, 10, 17, 9, 30);

  it("shows a title as it is, and three trailing dots as one ellipsis", () => {
    expect(displayTitle({ title: "Planning my 3A term", createdAt: nov17 })).toBe("Planning my 3A term");
    expect(displayTitle({ title: "I need to take CS 341 next term. Which l...", createdAt: nov17 })).toBe("I need to take CS 341 next term. Which l…");
  });

  it("names a thread without a title, or with the server’s default, by its date", () => {
    expect(displayTitle({ title: null, createdAt: nov17 })).toBe("Chat from 17 Nov");
    expect(displayTitle({ title: "  ", createdAt: nov17 })).toBe("Chat from 17 Nov");
    expect(displayTitle({ title: "New Chat", createdAt: nov17 })).toBe("Chat from 17 Nov");
  });

  it("says untitled when not even the date is known", () => {
    expect(displayTitle({ title: null, createdAt: null })).toBe("Untitled chat");
  });
});

describe("matchesSearch (CH-26)", () => {
  it("matches the title regardless of case, and everything for a blank search", () => {
    expect(matchesSearch("I need to take CS 341 next term", "cs 341")).toBe(true);
    expect(matchesSearch("Chat from 17 Nov", "  ")).toBe(true);
    expect(matchesSearch("Planning my 3A term", "cs 350")).toBe(false);
  });
});

describe("formatDayDate", () => {
  it("writes the weekday before the day and month", () => {
    expect(formatDayDate(new Date(2026, 10, 16, 15, 21))).toBe("Mon 16 Nov");
  });
});
