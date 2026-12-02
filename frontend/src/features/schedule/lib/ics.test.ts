import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSchedule, section } from "../testing/sections";
import { buildIcs, escapeText, exportableSections, foldLine, icsFileName, type IcsInput } from "./ics";
import { classSpan } from "./term";

const NOW = new Date(Date.UTC(2026, 10, 24, 15, 4, 5));

function exportOf(overrides: Partial<IcsInput> = {}): string {
  const sections = fixtureSchedule.entries.map((entry) => ({ section: entry.section, courseTitle: entry.courseTitle }));
  return buildIcs({
    scheduleId: 7,
    scheduleName: "Winter 2026",
    sections,
    span: classSpan(sections.map((entry) => entry.section), "1261"),
    now: NOW,
    ...overrides,
  });
}

/** The VEVENT whose SUMMARY is `summary`, unfolded, as "NAME:value" lines. */
function event(ics: string, summary: string): string[] {
  const unfolded = ics.replace(/\r\n /g, "");
  const events = unfolded.split("BEGIN:VEVENT").slice(1).map((block) => block.split("\r\n"));
  const found = events.find((lines) => lines.includes(`SUMMARY:${summary}`));
  if (found === undefined) throw new Error(`No event ${summary} in:\n${unfolded}`);
  return found;
}

describe("buildIcs: weekdays and dates (SC-54, SC-55, SC-57, BUG-03)", () => {
  it("starts a MWF 10:30–11:20 class on its first Monday and repeats it Monday, Wednesday and Friday", () => {
    const lines = event(exportOf(), "CS 135 LEC 001");
    expect(lines).toContain("DTSTART;TZID=America/Toronto:20260105T103000");
    expect(lines).toContain("DTEND;TZID=America/Toronto:20260105T112000");
    expect(lines.find((line) => line.startsWith("RRULE:"))).toMatch(/^RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=/);
  });

  it("starts a TTh class (written TR) on a Tuesday, and ends a 15:30–16:20 class at 162000 (SC-56)", () => {
    const lines = event(exportOf(), "ECE 105 LEC 001");
    expect(lines).toContain("DTSTART;TZID=America/Toronto:20260106T153000");
    expect(lines).toContain("DTEND;TZID=America/Toronto:20260106T162000");
    expect(lines.find((line) => line.startsWith("RRULE:"))).toContain("BYDAY=TU,TH;");
  });

  it("includes the last class: UNTIL is the end of April 6 in Waterloo, written in UTC", () => {
    // 23:59:59 EDT on April 6 is 03:59:59 UTC on April 7.
    expect(event(exportOf(), "CS 135 LEC 001")).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20260407T035959Z");
  });

  it("ends a class whose last day is in winter time at 04:59:59 UTC", () => {
    const winter = section(1, { day_pattern: "M", date_start: "2026-01-05", date_end: "2026-02-23" });
    const ics = exportOf({ sections: [{ section: winter, courseTitle: null }] });
    expect(event(ics, "CS 135 LEC 001")).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20260224T045959Z");
  });

  it("uses the term’s class dates for a section without dates, never January 1 to December 31", () => {
    const lines = event(exportOf(), "CS 135 TUT 101");
    expect(lines).toContain("DTSTART;TZID=America/Toronto:20260106T143000");
    expect(lines.find((line) => line.startsWith("RRULE:"))).toContain("UNTIL=20260407T035959Z");
  });

  it("falls back to the term code’s dates when no section has dates", () => {
    const undated = section(1, { day_pattern: "W", date_start: null, date_end: null });
    const ics = exportOf({ sections: [{ section: undated, courseTitle: null }], span: classSpan([undated], "1271") });
    expect(event(ics, "CS 135 LEC 001")).toContain("DTSTART;TZID=America/Toronto:20270106T103000");
  });
});

describe("buildIcs: one event per section (SC-58)", () => {
  it("makes a one-day test a single event, without a rule", () => {
    const lines = event(exportOf(), "CS 135 TST 201");
    expect(lines).toContain("DTSTART;TZID=America/Toronto:20260302T190000");
    expect(lines).toContain("DTEND;TZID=America/Toronto:20260302T205000");
    expect(lines.some((line) => line.startsWith("RRULE:"))).toBe(false);
  });

  it("leaves out sections without a meeting time, and writes one event for each other section", () => {
    const ics = exportOf();
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(5);
    expect(ics).not.toContain("PSYCH 101");
    expect(exportableSections(fixtureSchedule.entries, classSpan(fixtureSchedule.entries.map((entry) => entry.section), "1261"))).toHaveLength(5);
  });
});

describe("buildIcs: a valid file (SC-59)", () => {
  const ics = exportOf();

  it("is a calendar in Waterloo’s time zone, with CRLF lines", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VTIMEZONE\r\nTZID:America/Toronto\r\n");
    expect(ics).toContain("RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU");
    expect(ics.split("\r\n").every((line) => !line.includes("\n"))).toBe(true);
  });

  it("stamps every event and gives each a stable id", () => {
    const events = ics.split("BEGIN:VEVENT").length - 1;
    expect(ics.match(/DTSTAMP:20261124T150405Z/g)).toHaveLength(events);
    expect(event(ics, "CS 135 LEC 001")).toContain("UID:1001-7@goodbyequest.com");
  });

  it("writes the course and section code once, with the room and the course title", () => {
    const lines = event(ics, "CS 135 LEC 001");
    expect(lines).toContain("LOCATION:MC 4020");
    expect(lines.find((line) => line.startsWith("DESCRIPTION:"))).toBe("DESCRIPTION:Designing Functional Programs · Jane Doe\\nClass 1001");
    expect(ics).not.toContain("LEC LEC");
  });

  it("escapes commas, semicolons, backslashes and line breaks", () => {
    expect(escapeText("Plan A, the good one; really\\no\nnext")).toBe("Plan A\\, the good one\\; really\\\\no\\nnext");
    expect(exportOf({ scheduleName: "Plan A, v2" })).toContain("X-WR-CALNAME:Plan A\\, v2");
  });

  it("folds lines longer than 75 octets without splitting a character", () => {
    const long = `DESCRIPTION:${"é".repeat(60)}`;
    const folded = foldLine(long);
    const parts = folded.split("\r\n ");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => new TextEncoder().encode(part).length <= 75)).toBe(true);
    expect(parts.join("")).toBe(long);
  });

});

describe("buildIcs in another time zone", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("writes the same file whatever zone the browser is in", () => {
    const inToronto = exportOf();
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(new Date(2026, 0, 5).getTimezoneOffset()).toBe(-540);
    expect(exportOf()).toBe(inToronto);
  });
});

describe("icsFileName (SC-53)", () => {
  it("puts underscores for spaces and characters file systems refuse", () => {
    expect(icsFileName("Plan A")).toBe("Plan_A.ics");
    expect(icsFileName("Backup (mostly online)")).toBe("Backup_(mostly_online).ics");
    expect(icsFileName("a/b: c")).toBe("a_b__c.ics");
    expect(icsFileName("   ")).toBe("schedule.ics");
  });
});
