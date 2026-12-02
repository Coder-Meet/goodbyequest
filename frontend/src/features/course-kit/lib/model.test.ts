import { describe, expect, it } from "vitest";
import type { Section } from "@/domain/section";
import { PLAN_A_CLASS_NUMBERS, schedule, section, watched, withSeats } from "../testing/sections";
import { courseSlotsByAddOrder, planStateFor, toActivePlan } from "./plan";
import { RATING_KINDS, ratingSentence, readRating } from "./ratings";
import { alertLine, watchStateFor } from "./watch";
import { nothingPosted, whereAndWho } from "./where";

const planA = schedule(412, "Plan A", PLAN_A_CLASS_NUMBERS);

describe("plan state", () => {
  it("gives courses the colours in the order they were added, the first one Sky (slot 1)", () => {
    expect([...courseSlotsByAddOrder(planA)]).toEqual([
      ["CS 341", 1],
      ["CS 479", 2],
      ["MATH 135", 3],
      ["ECON 101", 4],
      ["BET 210", 5],
    ]);
  });

  it("lets the Schedule page’s own colours win over the add order", () => {
    const plan = toActivePlan(planA, (courseId) => (courseId === "CS 479" ? 7 : undefined));
    expect([plan.slotOf("CS 479"), plan.slotOf("CS 341"), plan.slotOf("PHYS 121")]).toEqual([7, 1, 1]);
  });

  it("marks a planned section with its schedule, colour and numbered conflict", () => {
    expect(planStateFor(section(8503), toActivePlan(planA))).toMatchObject({
      kind: "planned",
      scheduleId: 412,
      scheduleName: "Plan A",
      slot: 2,
      conflict: { number: 1, days: [1] },
    });
    expect(planStateFor(section(5607), toActivePlan(planA))).toMatchObject({ kind: "planned", conflict: null });
  });

  it("checks an unplanned section for clashes with the plan", () => {
    const state = planStateFor(section(3104), toActivePlan(planA));
    expect(state.kind === "notPlanned" ? state.clashes.map((clash) => clash.other.classNumber) : state).toEqual([5646]);
  });

  it("has nothing to check against while the term has no schedule", () => {
    expect(planStateFor(section(3104), null)).toEqual({ kind: "noPlan" });
  });
});

describe("watch state (DESIGN-SPEC m.3, CO-31, CO-33)", () => {
  const watchlist = [watched(228, 4904, "armed"), watched(229, 8503, "sent", new Date(2026, 10, 12, 9, 30))];

  it("joins the watchlist by class number: a watched section shows Watching, whatever its seats", () => {
    expect(watchStateFor(section(4904), watchlist, 5)).toEqual({ kind: "watching", item: watchlist[0] });
  });

  it("offers Watch only on a full section (enrolled at or over capacity)", () => {
    expect(watchStateFor(section(6073), watchlist, 5)).toEqual({ kind: "canWatch", slotsFull: false });
    expect(watchStateFor(withSeats(section(6073), 127, 125), watchlist, 5)).toEqual({ kind: "canWatch", slotsFull: false });
    expect(watchStateFor(section(5607), watchlist, 5)).toEqual({ kind: "none" }); // nearly full, 73/81
    expect(watchStateFor(section(5845), watchlist, 5)).toEqual({ kind: "none" }); // open
  });

  it("never offers Watch when the seats are not known (0/0)", () => {
    expect(watchStateFor(withSeats(section(6073), 0, 0), watchlist, 5)).toEqual({ kind: "none" });
  });

  it("switches Watch off once the term’s slots are all used", () => {
    expect(watchStateFor(section(6073), watchlist, 2)).toEqual({ kind: "canWatch", slotsFull: true });
  });

  it("says where the alert stands", () => {
    expect(watchlist.map(alertLine)).toEqual(["Alert on", "Emailed 12 Nov"]);
    expect(alertLine(watched(230, 5607, "off"))).toBeNull();
    expect(alertLine(watched(231, 5607, "sent", null))).toBeNull();
  });
});

describe("rating words (CO-21, CO-22, CD-07)", () => {
  it("reads 4 and up as the top level, 3 and up as the middle, below 3 as the bottom, with one decimal", () => {
    expect([readRating("liked", 4), readRating("easy", 3), readRating("useful", 2.9)]).toMatchObject([
      { text: "4.0", level: "good", word: "Well liked", slots: 3 },
      { text: "3.0", level: "middling", word: "Manageable", slots: 2 },
      { text: "2.9", level: "poor", word: "Less useful", slots: 1 },
    ]);
  });

  it("takes the level from the number as printed, so a rating shown as 4.0 is never 'Mixed'", () => {
    expect(readRating("liked", 3.96)).toMatchObject({ value: 3.96, text: "4.0", level: "good", word: "Well liked" });
    expect(readRating("useful", 2.96)).toMatchObject({ text: "3.0", level: "middling" });
  });

  it("has a word for every level of every rating", () => {
    const words = RATING_KINDS.flatMap((kind) => [4.5, 3.5, 1.5].map((value) => readRating(kind, value)?.word));
    expect(words).toEqual(["Well liked", "Mixed", "Not well liked", "Easy", "Manageable", "On the hard side", "Very useful", "Useful", "Less useful"]);
  });

  it("reads 0 and null as no rating, never as a score", () => {
    expect([readRating("liked", 0), readRating("easy", null), readRating("useful", undefined)]).toEqual([null, null, null]);
  });

  it("writes the sentence a rating stands for", () => {
    expect(ratingSentence("liked", readRating("liked", 3.9))).toBe("Liked 3.9 of 5 · Mixed");
    expect(ratingSentence("useful", null)).toBe("Useful · No ratings yet");
  });
});

describe("room and instructor (CO-29, CO-30, sparse data)", () => {
  const text = (s: Section) => whereAndWho(s).map((part) => `${part.posted ? "" : "~"}${part.text}`);

  it("prints 'Not posted' once for UW U with no instructor, the normal Winter 2027 row", () => {
    expect(text(section(5607))).toEqual(["~Not posted"]);
    expect(nothingPosted(whereAndWho(section(5607)))).toBe(true);
  });

  it("names the instructor beside 'Room TBA' when only the room is missing", () => {
    expect(text(section(5956))).toEqual(["~Room TBA", "Zahra Ahmed"]);
  });

  it("names no room for an online section without a meeting time: its days cell says Online", () => {
    expect(text(section(4904))).toEqual(["~Instructor TBA"]);
  });

  it("says Online here when an online section does have class times", () => {
    expect(text({ ...section(5607), location: { kind: "online" } })).toEqual(["Online", "~Instructor TBA"]);
  });

  it("prints a posted room with its building’s name", () => {
    const inRoom: Section = { ...section(5956), location: { kind: "room", text: "MC 4020", building: "MC", buildingName: "Mathematics & Computer" } };
    expect(text(inRoom)).toEqual(["MC 4020 (Mathematics & Computer)", "Zahra Ahmed"]);
    expect(text({ ...inRoom, location: { kind: "room", text: "MC 4020" }, instructor: null })).toEqual(["MC 4020", "~Instructor TBA"]);
  });
});
