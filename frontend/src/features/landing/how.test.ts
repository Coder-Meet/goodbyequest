import { describe, expect, it } from "vitest";
import { howBlocks, howSentences, howStory } from "./how";
import { sectionName } from "./week";

const story = howStory();

describe("How it works, worked out from Plan A (LA-04)", () => {
  it("tells the story the design draws: the conflict, the swap, and why LEC 001", () => {
    expect(sectionName(story.outgoing)).toBe("CS 479 LEC 003");
    expect(sectionName(story.incoming)).toBe("CS 479 LEC 001");
    expect(sectionName(story.staying)).toBe("MATH 135 TUT 101");
    expect(sectionName(story.otherClash)).toBe("ECON 101 LEC 002");
    expect(sectionName(story.shelved)).toBe("BET 210 LEC 081");
    // No time means online in the capture (snapshot.test.ts), which is what sentence 3 says of it.
    expect(story.shelved.time).toBeNull();
  });

  it("prints the design’s three sentences, one per state", () => {
    const sentences = howSentences(story);
    expect(sentences[1].text).toBe("CS 479 LEC 003 and MATH 135 TUT 101 overlap on Mon, 16:00 to 17:20.");
    expect(sentences[2].text).toBe(
      "Swap CS 479 LEC 003 for LEC 001: Mon Wed 10:00–11:20. It is the only CS 479 lecture that misses both MATH 135 TUT 101 and ECON 101 LEC 002. It is full too (68/68), so watch it.",
    );
    expect(sentences[3].text).toBe("Applied to Plan A. No conflicts. BET 210 is online with no set time and stays on the shelf.");
    expect(sentences[2].codes).toEqual(["LEC 001", "10:00–11:20", "68/68"]);
  });

  it("draws each block in the states it belongs to", () => {
    const blocks = howBlocks(story).map(({ meeting, look, steps }) => [sectionName(meeting.section), meeting.day, look, steps.join("")]);
    // The two halves of conflict 01, until the swap.
    expect(blocks).toContainEqual(["CS 479 LEC 003", 1, "conflictLeft", "12"]);
    expect(blocks).toContainEqual(["MATH 135 TUT 101", 1, "conflictRight", "12"]);
    // The lecture that moves is drawn on Wednesday too, then goes; the tutorial stays, plain.
    expect(blocks).toContainEqual(["CS 479 LEC 003", 3, "plain", "12"]);
    expect(blocks).toContainEqual(["MATH 135 TUT 101", 1, "plain", "3"]);
    // The proposal, dashed, then applied.
    expect(blocks).toContainEqual(["CS 479 LEC 001", 1, "proposed", "2"]);
    expect(blocks).toContainEqual(["CS 479 LEC 001", 3, "plain", "3"]);
    // Everything else is there in every state.
    expect(blocks).toContainEqual(["CS 341 LEC 001", 2, "plain", "123"]);
    expect(blocks.filter(([, , , steps]) => steps === "123")).toHaveLength(8);
  });
});
