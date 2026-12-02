import { describe, expect, it } from "vitest";
import { forgetExplorerPlaces, recallExplorer, rememberExplorer } from "./explorerMemory";

describe("the explorer’s place per history entry (CO-19)", () => {
  it("gives back what was remembered for an entry, and nothing for an entry never left", () => {
    rememberExplorer("entry-a", { scrollTop: 1840, anchor: null, expanded: ["CS 341"] });
    expect(recallExplorer("entry-a")).toEqual({ scrollTop: 1840, anchor: null, expanded: ["CS 341"] });
    expect(recallExplorer("entry-never")).toBeUndefined();
  });

  it("keeps the latest place when an entry is left twice", () => {
    rememberExplorer("entry-b", { scrollTop: 10, anchor: null, expanded: [] });
    rememberExplorer("entry-b", { scrollTop: 900, anchor: { courseId: "MATH 135", offset: 12 }, expanded: ["MATH 135"] });
    expect(recallExplorer("entry-b")).toEqual({ scrollTop: 900, anchor: { courseId: "MATH 135", offset: 12 }, expanded: ["MATH 135"] });
  });

  it("forgets the oldest entries past 25, counting a revisit as recent", () => {
    rememberExplorer("kept", { scrollTop: 1, anchor: null, expanded: [] });
    for (let entry = 0; entry < 24; entry += 1) rememberExplorer(`filler-${entry}`, { scrollTop: entry, anchor: null, expanded: [] });
    rememberExplorer("kept", { scrollTop: 2, anchor: null, expanded: [] });
    rememberExplorer("one-more", { scrollTop: 0, anchor: null, expanded: [] });
    expect(recallExplorer("kept")).toEqual({ scrollTop: 2, anchor: null, expanded: [] });
    expect(recallExplorer("filler-0")).toBeUndefined();
    expect(recallExplorer("filler-1")).toBeDefined();
    expect(recallExplorer("one-more")).toBeDefined();
  });

  it("forgets every place at once", () => {
    rememberExplorer("entry-c", { scrollTop: 5, anchor: null, expanded: [] });
    forgetExplorerPlaces();
    expect(recallExplorer("entry-c")).toBeUndefined();
  });
});
