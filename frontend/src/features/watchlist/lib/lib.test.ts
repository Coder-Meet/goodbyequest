import { describe, expect, it } from "vitest";
import { toSeats } from "@/domain/seats";
import { normalizeWatchlistItem, type WatchlistItem } from "@/domain/watchlist";
import { buildWatchlistItem } from "@/test/factories";
import { alertControlFor, emailedWhen } from "./alertControl";
import { groupByStatus } from "./groups";
import { type CourseSeatsRead, seatsLine, watchedCourses, withLiveSeats } from "./liveSeats";
import { placeAndPerson } from "./placeAndPerson";
import { armedCount, armedSentence, joinList, turnOffLabel } from "./unsubscribe";

type Raw = Parameters<typeof buildWatchlistItem>[0];

/** A watched section as the page gets it, from the server's shape. */
const item = (overrides: Raw = {}): WatchlistItem => normalizeWatchlistItem(buildWatchlistItem(overrides));

const FULL = { seats_current: 67, seats_capacity: 67 };
const NEARLY_FULL = { seats_current: 73, seats_capacity: 81 };
const OPEN = { seats_current: 3, seats_capacity: 120 };
const UNKNOWN = { seats_current: 0, seats_capacity: 0 };
const ARMED = { notify_enabled: true, last_notified_at: null };
const SENT = { notify_enabled: false, last_notified_at: "2026-11-12 14:03:27.918204+00:00" };
const OFF = { notify_enabled: false, last_notified_at: null };

describe("alertControlFor (WL-12, WL-13, BUG-17)", () => {
  it("offers Notify me only on a full section with no alert", () => {
    expect(alertControlFor(item({ ...FULL, ...OFF }))).toEqual({ kind: "notify" });
    for (const seats of [NEARLY_FULL, OPEN, UNKNOWN]) expect(alertControlFor(item({ ...seats, ...OFF }))).toEqual({ kind: "fullOnly" });
  });

  it("shows an alert that is on, with a way to turn it off, whatever the seats say (BUG-17)", () => {
    expect(alertControlFor(item({ ...FULL, ...ARMED }))).toEqual({ kind: "on", openNow: false });
    expect(alertControlFor(item({ ...OPEN, ...ARMED }))).toEqual({ kind: "on", openNow: true });
    expect(alertControlFor(item({ ...NEARLY_FULL, ...ARMED }))).toEqual({ kind: "on", openNow: true });
    // No seat count is no evidence of room: nothing says the email is about to go out.
    expect(alertControlFor(item({ ...UNKNOWN, ...ARMED }))).toEqual({ kind: "on", openNow: false });
  });

  it("keeps an emailed alert distinct, offering to turn it on again only while the section is full", () => {
    const at = new Date("2026-11-12T14:03:27.918Z");
    expect(alertControlFor(item({ ...FULL, ...SENT }))).toEqual({ kind: "emailed", at, rearm: true });
    expect(alertControlFor(item({ ...UNKNOWN, ...SENT }))).toEqual({ kind: "emailed", at, rearm: false });
  });

  it("calls an emailed section with room now 'opened'", () => {
    const at = new Date("2026-11-12T14:03:27.918Z");
    expect(alertControlFor(item({ ...OPEN, ...SENT }))).toEqual({ kind: "opened", at });
    expect(alertControlFor(item({ ...NEARLY_FULL, ...SENT }))).toEqual({ kind: "opened", at });
  });
});

describe("emailedWhen", () => {
  const now = new Date(2026, 10, 25, 15, 30);
  it("prints today’s email by its time, this year’s by its day, and older ones with the year", () => {
    expect(emailedWhen(new Date(2026, 10, 25, 9, 5), now)).toEqual({ text: "09:05", preposition: "at" });
    expect(emailedWhen(new Date(2026, 10, 12, 9, 5), now)).toEqual({ text: "12 Nov", preposition: "on" });
    expect(emailedWhen(new Date(2025, 10, 12, 9, 5), now)).toEqual({ text: "12 Nov 2025", preposition: "on" });
  });
});

describe("groupByStatus (WL-08, BUG-47)", () => {
  it("puts full sections first, then nearly full, open and unknown, keeping the server’s order inside each", () => {
    const items = [
      item({ id: 1, ...OPEN }),
      item({ id: 2, ...FULL }),
      item({ id: 3, ...UNKNOWN }),
      item({ id: 4, ...NEARLY_FULL }),
      item({ id: 5, ...FULL }),
    ];
    expect(groupByStatus(items).map((group) => [group.status, group.items.map(({ id }) => id)])).toEqual([
      ["full", [2, 5]],
      ["nearlyFull", [4]],
      ["open", [1]],
      ["unknown", [3]],
    ]);
  });

  it("reads the status from the numbers, not the server’s word: 0/0 that the server calls available is unknown", () => {
    const [group] = groupByStatus([item({ ...UNKNOWN, status: "available" })]);
    expect(group?.status).toBe("unknown");
  });

  it("counts over-enrolment as full and leaves out empty groups", () => {
    expect(groupByStatus([item({ seats_current: 127, seats_capacity: 125 })]).map(({ status }) => status)).toEqual(["full"]);
    expect(groupByStatus([])).toEqual([]);
  });
});

describe("placeAndPerson (WL-09)", () => {
  it("says once that neither room nor instructor is posted, the normal Winter 2027 case", () => {
    expect(placeAndPerson(item().section)).toBe("Room, instructor TBA");
  });

  it("names only the instructor after an online section’s Online, and Online after a timed one", () => {
    expect(placeAndPerson(item({ location: "ONLN ONLINE", day_pattern: null, start_time: null, end_time: null }).section)).toBe("Instructor TBA");
    expect(placeAndPerson(item({ location: "ONLN ONLINE" }).section)).toBe("Online · Instructor TBA");
  });

  it("prints what is posted, each missing part with its own TBA", () => {
    expect(placeAndPerson(item({ location: "UW MC 4020", professor: "Jane Doe" }).section)).toBe("MC 4020 · Jane Doe");
    expect(placeAndPerson(item({ location: "UW MC 4020" }).section)).toBe("MC 4020 · Instructor TBA");
    expect(placeAndPerson(item({ professor: "Jane Doe" }).section)).toBe("Room TBA · Jane Doe");
  });
});

describe("the unsubscribe prompt’s words (WL-21)", () => {
  it("names the alerts that are on in one term", () => {
    expect(armedSentence([{ termLabel: "Winter 2027", names: ["BET 210 LEC 081", "MATH 135 LEC 081"] }])).toBe(
      "Two alerts are on in Winter 2027: BET 210 LEC 081 and MATH 135 LEC 081.",
    );
    expect(armedSentence([{ termLabel: "Winter 2027", names: ["BET 210 LEC 081"] }, { termLabel: "Spring 2027", names: [] }])).toBe(
      "One alert is on in Winter 2027: BET 210 LEC 081.",
    );
  });

  it("names every term’s alerts, since emails come from all of them", () => {
    const terms = [
      { termLabel: "Winter 2027", names: ["BET 210 LEC 081", "MATH 135 LEC 081"] },
      { termLabel: "Spring 2027", names: ["CS 341 LEC 001"] },
    ];
    expect(armedSentence(terms)).toBe("Three alerts are on: BET 210 LEC 081 and MATH 135 LEC 081 in Winter 2027; CS 341 LEC 001 in Spring 2027.");
    expect(armedCount(terms)).toBe(3);
  });

  it("says when none is on", () => {
    expect(armedSentence([{ termLabel: "Winter 2027", names: [] }])).toBe("None of your alerts are on, so no more alert emails will come.");
  });

  it("labels the action by what it turns off", () => {
    expect(turnOffLabel(1)).toBe("Turn off the alert");
    expect(turnOffLabel(2)).toBe("Turn off 2 alerts");
    expect(joinList(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("live seats over the stored copy (WL-20, BUG-48)", () => {
  const at = new Date("2026-11-25T15:22:00Z");
  const later = new Date("2026-11-25T15:24:00Z");
  const cs341 = item({ id: 228, course_id: "CS 341", section_id: 5607, ...NEARLY_FULL });
  const cs341Tutorial = item({ id: 229, course_id: "CS 341", section_id: 5610, ...OPEN });
  const math = item({ id: 231, course_id: "MATH 135", section_id: 6096, ...OPEN });
  const gone = item({ id: 233, course_id: "BET 210", section_id: 4904, ...UNKNOWN });
  const live = (time: Date, seats: [number, number, number][]): CourseSeatsRead => ({
    kind: "live",
    byClassNumber: new Map(seats.map(([classNumber, enrolled, capacity]) => [classNumber, toSeats(enrolled, capacity)])),
    at: time,
  });
  const reads = (byCourse: Record<string, CourseSeatsRead>) => (courseId: string) => byCourse[courseId] ?? { kind: "pending" };

  it("asks once per course, in the rows' order", () => {
    expect(watchedCourses([cs341, math, cs341Tutorial, gone])).toEqual(["CS 341", "MATH 135", "BET 210"]);
  });

  it("puts UW’s numbers on the rows it lists, with its time, so the status follows them", () => {
    const watched = withLiveSeats([cs341, math], reads({ "CS 341": live(at, [[5607, 81, 81]]), "MATH 135": live(later, [[6096, 3, 120]]) }));
    expect(watched.items[0]?.section.seats).toEqual(toSeats(81, 81));
    expect(alertControlFor(watched.items[0] ?? cs341)).toEqual({ kind: "notify" });
    expect(watched.sourceOf(228)).toEqual({ kind: "live", at });
    expect(watched.sourceOf(231)).toEqual({ kind: "live", at: later });
    // The oldest time, so the line is true of every row.
    expect(seatsLine(watched)).toEqual({ kind: "live", at });
  });

  it("keeps the stored numbers, marked saved, where UW gave none: a failure, the stored copy, or a class it does not list", () => {
    const watched = withLiveSeats(
      [cs341, cs341Tutorial, math],
      reads({ "CS 341": live(at, [[5607, 81, 81]]), "MATH 135": { kind: "unavailable" } }),
    );
    expect(watched.items[1]).toBe(cs341Tutorial);
    expect(watched.sourceOf(229)).toEqual({ kind: "saved" });
    expect(watched.items[2]).toBe(math);
    expect(watched.sourceOf(231)).toEqual({ kind: "saved" });
    expect(seatsLine(watched)).toEqual({ kind: "mixed" });
    expect(seatsLine(withLiveSeats([math], reads({ "MATH 135": { kind: "unavailable" } })))).toEqual({ kind: "saved" });
  });

  it("says checking while any first answer is on its way, whatever the others say", () => {
    const watched = withLiveSeats([cs341, math], reads({ "CS 341": live(at, [[5607, 81, 81]]) }));
    expect(watched.sourceOf(231)).toEqual({ kind: "checking" });
    expect(seatsLine(watched)).toEqual({ kind: "checking" });
  });

  it("does not count a row with no seat count as saved: it says Unknown already", () => {
    expect(seatsLine(withLiveSeats([gone], reads({ "BET 210": { kind: "unavailable" } })))).toEqual({ kind: "none" });
    expect(seatsLine(withLiveSeats([gone, math], reads({ "BET 210": live(later, []), "MATH 135": live(at, [[6096, 3, 120]]) })))).toEqual({
      kind: "live",
      at,
    });
    expect(seatsLine(withLiveSeats([], reads({})))).toEqual({ kind: "none" });
  });
});
