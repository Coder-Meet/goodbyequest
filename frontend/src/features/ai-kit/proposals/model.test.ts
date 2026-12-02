import { describe, expect, it } from "vitest";
import { ApiError } from "@/api";
import { PROPOSAL_FAILURES } from "@/domain";
import type { AppliedOutcome } from "../overlay/messageOverlayStore";
import { proposal, schedule, scheduleEntry, swapProposal } from "../testing/proposals";
import { newConflictCount, overlapsAfter, rowsBringingConflicts } from "./conflicts";
import { sharedMeetingDays } from "@/features/course-kit";
import { conflictCount, duplicatesOf, fitOf, fullReplacedLabel, pendingConflictCount } from "./fit";
import {
  appliedSummary,
  appliedWhen,
  applyLabel,
  askAgainRequest,
  clashNote,
  duplicateSentence,
  failureSentences,
  fitSentence,
  fullSentence,
  leftOutNote,
  mayPassOnRetry,
  noneApplied,
  requestFailure,
  retryFailure,
  retryLabel,
  SEATS_FRESH_MS,
  seatsAge,
  skipSentence,
  slotsLeft,
  undoFailure,
  undoLabel,
} from "./proposalCopy";
import { rowNames, rowsOf, skipReasonOf } from "./rows";
import { reverseOf, undoPlanOf } from "./undo";
import { changeText, meetingParts, replacedLabel, roomText } from "./words";

const planA = (...courses: Parameters<typeof scheduleEntry>[0][]) => schedule({ courses: courses.map((course) => scheduleEntry(course)) });

describe("rows (PC-09, PC-17)", () => {
  it("keeps each proposal’s P-number when rows above it are removed", () => {
    const rows = rowsOf([proposal(), proposal({ section_id: 5998 }), proposal({ section_id: 5999 })], [0]);
    expect(rows.map((row) => [row.index, row.number])).toEqual([
      [1, 2],
      [2, 3],
    ]);
    expect(rowNames(rows)).toBe("P2 and P3");
  });

  it("says why a proposal will not be sent", () => {
    expect(skipReasonOf(proposal({ action: "replace" }))).toBe("unsupported");
    expect(skipReasonOf(proposal({ section_id: null }))).toBe("noSection");
    expect(skipReasonOf(swapProposal({ old_section_id: null }))).toBe("noReplaced");
    expect(skipReasonOf(swapProposal())).toBeNull();
  });
});

describe("words (PC-05, PC-06, PC-08)", () => {
  it("prints the change in codes", () => {
    expect(changeText(proposal())).toBe("CS 341 LEC 003");
    expect(changeText(swapProposal())).toBe("CS 341 LEC 001 → LEC 003");
    expect(changeText(swapProposal({ old_section_code: null, old_section_id: null }))).toBe("CS 341 current section → LEC 003");
    expect(changeText(proposal({ section_id: null, section_code: null }))).toBe("CS 341");
  });

  it("reads a bare old section number as Sec, and falls back to the class number", () => {
    expect(replacedLabel(swapProposal({ old_section_code: "101" }).replaces)).toBe("Sec 101");
    expect(replacedLabel(swapProposal({ old_section_code: null }).replaces)).toBe("Class 5607");
  });

  it("says when and where a section meets, never leaving a blank", () => {
    expect(meetingParts(proposal().section ?? fail())).toEqual({ days: "Tue Thu", time: "13:00–14:20" });
    expect(meetingParts(proposal({ start_time: null, end_time: null }).section ?? fail()).days).toBe("Tue Thu, time not posted");
    expect(meetingParts(proposal({ day_pattern: null, start_time: null, end_time: null, location: "ONLN ONLINE" }).section ?? fail()).days).toBe("Online");
    expect(roomText({ kind: "tba" })).toBe("On campus, not posted yet");
    expect(roomText({ kind: "room", text: "MC 4020", buildingName: "Mathematics & Computer" })).toBe("MC 4020 (Mathematics & Computer)");
  });
});

function fail(): never {
  throw new Error("expected a section");
}

/** The fit of a card's only row. */
function fitAlone(change: ReturnType<typeof proposal>, plan: ReturnType<typeof schedule>) {
  const rows = rowsOf([change], []);
  return fitOf(rows[0] ?? fail(), plan, rows);
}

describe("fitOf and duplicatesOf (spec m.2)", () => {
  const math = {
    schedule_course_id: 2,
    section_id: 5646,
    course_id: "MATH 135",
    section_code: "LEC 001",
    day_pattern: "MWF",
    start_time: "13:30:00",
    end_time: "14:20:00",
  };

  it("finds a clash on a shared day with overlapping minutes", () => {
    const tutorial = proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" });
    const fit = fitAlone(tutorial, planA(math));
    expect(fit?.kind).toBe("clashes");
    expect(fit?.kind === "clashes" && fit.overlaps.map((overlap) => [overlap.section.classNumber, overlap.days, overlap.proposal])).toEqual([
      [5646, [5], null],
    ]);
  });

  it("fits when the days differ or one class ends as the other starts", () => {
    const thursday = proposal({ day_pattern: "Th", start_time: "13:30", end_time: "14:20" });
    expect(fitAlone(thursday, planA(math))?.kind).toBe("fits");
    const backToBack = proposal({ day_pattern: "M", start_time: "14:20", end_time: "15:10" });
    expect(fitAlone(backToBack, planA(math))?.kind).toBe("fits");
  });

  it("ignores the section a swap replaces, and a planned section of the same course and type", () => {
    const plan = planA({ section_id: 5607, section_code: "LEC 001", day_pattern: "TTh", start_time: "13:00:00", end_time: "14:20:00" });
    expect(fitAlone(swapProposal(), plan)?.kind).toBe("fits");
    expect(fitAlone(proposal(), plan)?.kind).toBe("fits");
    expect(duplicatesOf(rowsOf([proposal()], []), plan)).toEqual([
      expect.objectContaining({ courseId: "CS 341", existing: [expect.objectContaining({ classNumber: 5607 })] }),
    ]);
  });

  it("ignores the section a swap replaces even when the type rule cannot tell them apart (older data: bare numbers)", () => {
    // "1" and "3" carry no type, so only the replaced-class rule keeps Sec 1 from clashing with its own swap.
    const plan = planA({ section_id: 5607, section_code: "1", day_pattern: "TTh", start_time: "13:00:00", end_time: "14:20:00" });
    const rows = rowsOf([swapProposal({ section_code: "3", old_section_code: "1" })], []);
    const [row] = rows;
    const fit = fitOf(row ?? fail(), plan, rows);
    expect(fit?.kind).toBe("fits");
    expect(fit?.kind === "fits" && row !== undefined ? fitSentence(fit, row, "Plan A") : null).toBe(
      "Fits Plan A once Sec 1 goes: nothing else meets Tue Thu 13:00–14:20.",
    );
  });

  it("does not count two classes as clashing when their dates never meet", () => {
    const meeting = { day_pattern: "TTh", start_time: "13:00:00", end_time: "14:20:00" };
    const plan = planA(
      { ...meeting, section_id: 1, course_id: "PHYS 121", date_start: "2027-01-04", date_end: "2027-02-12" },
      { ...meeting, schedule_course_id: 2, section_id: 2, course_id: "CHEM 120", date_start: "2027-02-22", date_end: "2027-04-12" },
      { ...meeting, schedule_course_id: 3, section_id: 3, course_id: "MATH 136", date_start: "2027-02-01", date_end: "2027-03-01" },
    );
    const [first, ...others] = plan.entries.map((entry) => entry.section);
    const overlapping = others.filter((other) => sharedMeetingDays(first ?? fail(), other).length > 0).map((other) => other.courseId);
    expect(overlapping).toEqual(["MATH 136"]);
  });

  it("has nothing to check for a section without a time, or a removal", () => {
    expect(fitAlone(proposal({ start_time: null, end_time: null }), planA(math))).toEqual({ kind: "unknown" });
    expect(fitAlone(proposal({ action: "remove" }), planA(math))).toBeNull();
  });
});

describe("two proposals that meet each other (one conflict, not two)", () => {
  // CS 341 LEC 003 (class 5891) and CS 350 LEC 001 (class 6001), both Tue Thu, overlapping 13:30–14:20.
  const lecture = proposal();
  const systemsRaw = { section_id: 6001, course_id: "CS 350", section_code: "LEC 001", start_time: "13:30", end_time: "14:50" };
  const systems = proposal(systemsRaw);
  const rows = rowsOf([lecture, systems], []);
  const both: AppliedOutcome[] = [
    { row: 0, outcome: "applied", failure: null },
    { row: 1, outcome: "applied", failure: null },
  ];
  const math = {
    schedule_course_id: 2,
    section_id: 5646,
    course_id: "MATH 135",
    section_code: "LEC 001",
    day_pattern: "TTh",
    start_time: "14:30:00",
    end_time: "15:20:00",
  };
  const withBoth = (...others: Parameters<typeof scheduleEntry>[0][]) =>
    planA(
      ...others,
      { schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" },
      { schedule_course_id: 9, section_id: 6001, course_id: "CS 350", section_code: "LEC 001", start_time: "13:30:00", end_time: "14:50:00" },
    );

  it("checks each proposal against the card’s others, since Apply sends them together", () => {
    const empty = schedule({ courses: [] });
    const fits = rows.map((row) => fitOf(row, empty, rows));
    expect(fits.map((fit) => (fit?.kind === "clashes" ? fit.overlaps.map((overlap) => [overlap.section.courseId, overlap.proposal]) : fit?.kind))).toEqual([
      [["CS 350", 2]],
      [["CS 341", 1]],
    ]);
    expect(pendingConflictCount(fits)).toBe(1);
    // Alone on the card, each one fits.
    expect(fitAlone(lecture, empty)?.kind).toBe("fits");
    // A row the card will not send is not checked, and nothing is checked against it: an action the
    // app cannot make, and a swap that does not say which section it replaces.
    const unsent = rowsOf([lecture, proposal({ ...systemsRaw, action: "replace" })], []);
    expect(unsent.map((row) => fitOf(row, empty, unsent)?.kind ?? null)).toEqual(["fits", null]);
    const incompleteSwap = rowsOf([lecture, swapProposal({ ...systemsRaw, old_section_id: null })], []);
    const incompleteFits = incompleteSwap.map((row) => fitOf(row, empty, incompleteSwap));
    expect(incompleteFits.map((fit) => fit?.kind ?? null)).toEqual(["fits", null]);
    expect(pendingConflictCount(incompleteFits)).toBe(0);
  });

  it("counts a pair once, whichever side names it", () => {
    expect(conflictCount([])).toBe(0);
    expect(
      conflictCount([
        [5891, 6001],
        [6001, 5891],
        [6001, 5646],
      ]),
    ).toBe(2);
  });

  it("notes the overlap under each applied row but counts one new conflict", () => {
    const notes = overlapsAfter(rows, both, withBoth());
    expect(notes.map((note) => [note.row, note.other, note.between])).toEqual([
      [0, "CS 350 LEC 001", [5891, 6001]],
      [1, "CS 341 LEC 003", [6001, 5891]],
    ]);
    expect(newConflictCount(notes)).toBe(1);
    expect(appliedSummary(newConflictCount(notes), "Plan A")).toBe("Plan A now has a new conflict.");
  });

  it("never notes a refused row, or a removal", () => {
    const refused: AppliedOutcome[] = [
      { row: 0, outcome: "applied", failure: null },
      { row: 1, outcome: "failed", failure: "other" },
    ];
    expect(
      overlapsAfter(rows, refused, planA({ schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" })),
    ).toEqual([]);
  });

  it("takes back the later of two rows that clash with each other, and only that one", () => {
    expect([...rowsBringingConflicts(overlapsAfter(rows, both, withBoth()))]).toEqual([1]);
  });

  it("takes back only the earlier row when it clashes with the student’s own section and with the later row", () => {
    // P1 meets MATH 135 LEC 001 (12:30–13:20) and P2; P2 meets only P1. The schedule lists P2's
    // section before MATH 135, so the pair of rows is read first: taking back P1 alone clears both.
    const earlyMath = { ...math, section_id: 5647, start_time: "12:30:00", end_time: "13:20:00" };
    const notes = overlapsAfter(
      rows,
      both,
      planA(
        { schedule_course_id: 8, section_id: 5891, section_code: "LEC 003", start_time: "13:00:00", end_time: "14:20:00" },
        { schedule_course_id: 9, section_id: 6001, course_id: "CS 350", section_code: "LEC 001", start_time: "13:30:00", end_time: "14:50:00" },
        earlyMath,
      ),
    );
    expect(newConflictCount(notes)).toBe(2);
    expect([...rowsBringingConflicts(notes)]).toEqual([0]);
  });

  it("takes back a row that clashes with the student’s own section, and then nothing more for the pair it is in", () => {
    // CS 350 also meets MATH 135 (14:30–14:50): taking back P2 clears both conflicts.
    const notes = overlapsAfter(rows, both, withBoth(math));
    expect(newConflictCount(notes)).toBe(2);
    expect([...rowsBringingConflicts(notes)]).toEqual([1]);
  });
});

describe("fullReplacedLabel (spec e: Full too, like LEC 003)", () => {
  it("names the section a swap takes out only when the schedule shows it full", () => {
    const [swap] = rowsOf([swapProposal()], []);
    const row = swap ?? fail();
    expect(fullReplacedLabel(row, planA({ section_id: 5607, section_code: "LEC 001", seats_current: 81, seats_capacity: 81 }))).toBe("LEC 001");
    expect(fullReplacedLabel(row, planA({ section_id: 5607, section_code: "LEC 001", seats_current: 73, seats_capacity: 81 }))).toBeNull();
    expect(fullReplacedLabel(row, planA())).toBeNull();
    const add = rowsOf([proposal()], [])[0] ?? fail();
    expect(fullReplacedLabel(add, planA({ section_id: 5607, section_code: "LEC 001", seats_current: 81, seats_capacity: 81 }))).toBeNull();
  });
});

describe("undo plans", () => {
  const before = planA(
    { section_id: 5607, section_code: "LEC 001" },
    { schedule_course_id: 2, section_id: 5997, section_code: "TUT 101", day_pattern: "F", start_time: "10:30:00", end_time: "11:20:00" },
  );

  it("removes an add, adds back a removal with the real section, and swaps a swap back", () => {
    expect(reverseOf(proposal(), before)).toMatchObject({ action: "remove", section: { classNumber: 5891 } });
    expect(reverseOf(proposal({ action: "remove", section_id: 5997, section_code: "TUT 101" }), before)).toMatchObject({
      action: "add",
      section: { classNumber: 5997, label: "TUT 101", days: [5] },
    });
    expect(reverseOf(swapProposal(), before)).toMatchObject({
      action: "swap",
      section: { classNumber: 5607, label: "LEC 001" },
      replaces: { classNumber: 5891, code: "LEC 003" },
    });
  });

  it("offers no undo when an applied change cannot be turned around exactly", () => {
    const rows = rowsOf([swapProposal({ old_section_id: 1234 })], []);
    expect(undoPlanOf(rows, [{ row: 0, outcome: "applied", failure: null }], before)).toBeNull();
  });

  it("undoes only what was applied, last first", () => {
    const rows = rowsOf([proposal(), swapProposal({ section_id: 5998, section_code: "TUT 102", old_section_id: 5997, old_section_code: "TUT 101" })], []);
    const plan = undoPlanOf(
      rows,
      [
        { row: 0, outcome: "applied", failure: null },
        { row: 1, outcome: "applied", failure: null },
      ],
      before,
    );
    expect(plan?.map((change) => [change.action, change.section?.classNumber])).toEqual([
      ["swap", 5997],
      ["remove", 5891],
    ]);
    expect(undoPlanOf(rows, [{ row: 1, outcome: "failed", failure: "other" }], before)).toBeNull();
  });
});

describe("the card’s sentences", () => {
  const [p1, p2] = rowsOf([swapProposal(), proposal({ section_id: 5998, section_code: "TUT 102" })], []);
  const row1 = p1 ?? fail();
  const row2 = p2 ?? fail();

  it("labels Apply and Undo by P-number for one change and by count for more (spec e, m.10)", () => {
    expect(applyLabel([row1], false, false)).toBe("Apply P1");
    expect(applyLabel([row1], true, false)).toBe("Apply 1 change");
    expect(applyLabel([row1, row2], false, true)).toBe("Applying 2 changes…");
    expect(undoLabel([row1], false)).toBe("Undo P1");
    expect(undoLabel([row1, row2], false)).toBe("Undo 2 changes");
    expect(undoLabel([row1], true)).toBe("Undoing…");
  });

  it("notes rows left out and the conflicts applying would add", () => {
    expect(leftOutNote([row2])).toBe("P2 is left out.");
    expect(clashNote([row2], 1, "Plan A", 0)).toBe("Applying P2 adds a conflict to Plan A.");
    expect(clashNote([row2], 1, "Plan A", 1)).toBe("Applying P2 adds a second conflict to Plan A.");
    expect(clashNote([row1, row2], 2, "Plan A", 0)).toBe("Applying P1 and P2 adds 2 conflicts to Plan A.");
    expect(clashNote([row1, row2], 2, "Plan A", 3)).toBe("Applying P1 and P2 adds 2 more conflicts to Plan A.");
    // P1 and P2 clash only with each other: one conflict.
    expect(clashNote([row1, row2], 1, "Plan A", 0)).toBe("Applying P1 and P2 adds a conflict to Plan A.");
  });

  it("explains a row left out (PC-17), naming the model’s own word for the change when it sent one (m.10)", () => {
    expect(skipSentence(row2, "unsupported")).toMatch(/^The advisor sent a kind of change GoodbyeQuest can’t make\. .* P2 is left out and isn’t sent\./);
    const [, replace] = rowsOf([swapProposal(), proposal({ action: "replace", section_id: 5998, section_code: "TUT 102" })], []);
    expect(skipSentence(replace ?? fail(), "unsupported")).toBe(
      "The advisor sent this as “replace”. GoodbyeQuest can only add, remove or swap a section, so P2 is left out and isn’t sent. Ask again if you still want it.",
    );
  });

  it("says a swap fits once the old section goes", () => {
    const plan = planA({ section_id: 5607, section_code: "LEC 001" });
    const fit = fitOf(row1, plan, [row1]);
    expect(fit?.kind === "fits" ? fitSentence(fit, row1, "Plan A") : null).toBe("Fits Plan A once LEC 001 goes: nothing else meets Tue Thu 13:00–14:20.");
  });

  it("words a duplicate the way the design does (m.2)", () => {
    const plan = planA(
      { section_id: 5607, section_code: "LEC 001" },
      { schedule_course_id: 2, section_id: 5997, section_code: "TUT 101", day_pattern: "F", start_time: "10:30:00", end_time: "11:20:00" },
    );
    const adds = rowsOf([proposal(), proposal({ section_id: 5999, section_code: "TUT 103", day_pattern: "F", start_time: "13:30", end_time: "14:20" })], []);
    const [duplicate] = duplicatesOf(adds, plan);
    expect(duplicate === undefined ? null : duplicateSentence(duplicate, "Plan A")).toBe(
      "Plan A already has CS 341 LEC 001 and TUT 101. These are adds, not swaps, so applying both leaves Plan A with two CS 341 lectures and two tutorials.",
    );
  });

  it("says why the server refused a change and what is still true (m.5)", () => {
    const tutorial = rowsOf([swapProposal({ section_id: 5998, section_code: "TUT 102", old_section_id: 5997, old_section_code: "TUT 101" })], [])[0] ?? fail();
    expect(failureSentences(tutorial, "termMismatch", "Winter 2027", "Plan A")).toEqual([
      "The server refused it: when it checked, it found no class 5998 in Winter 2027 (term_mismatch). That happens when UW cancels a section after the advisor looked it up, or the advisor sent a wrong number.",
      "TUT 101 is still in Plan A, so you still have a tutorial.",
    ]);
    // Any other refusal is not guessed at: the data layer does not say which it was.
    expect(failureSentences(row2, "other", "Winter 2027", "Plan A")).toEqual([
      "The server refused it when it checked Plan A again.",
      "Nothing was added to Plan A.",
    ]);
    expect(askAgainRequest(tutorial, "Plan A")).toBe("Can you find another CS 341 tutorial that fits Plan A?");
  });

  it("words each refusal from the server’s code, and claims nothing still true that the refusal contradicts (lead ruling 13j)", () => {
    const tutorial = rowsOf([swapProposal({ section_id: 5998, section_code: "TUT 102", old_section_id: 5997, old_section_code: "TUT 101" })], [])[0] ?? fail();
    expect(failureSentences(tutorial, "alreadyInSchedule", "Winter 2027", "Plan A")).toEqual([
      "The server refused it: CS 341 TUT 102 is already in Plan A.",
      "TUT 101 is still in Plan A, so you still have a tutorial.",
    ]);
    expect(failureSentences(tutorial, "notInSchedule", "Winter 2027", "Plan A")).toEqual(["The server refused it: Plan A has no CS 341 TUT 101 to replace."]);
    expect(failureSentences(tutorial, "notSaved", "Winter 2027", "Plan A")).toEqual([
      "The server couldn’t save it this time, so it wrote nothing. A second try usually goes through.",
      "TUT 101 is still in Plan A, so you still have a tutorial.",
    ]);
    const remove = rowsOf([proposal({ action: "remove", section_id: 5997, section_code: "TUT 101" })], [])[0] ?? fail();
    expect(failureSentences(remove, "notInSchedule", "Winter 2027", "Plan A")).toEqual(["The server refused it: CS 341 TUT 101 isn’t in Plan A any more."]);
    expect(failureSentences(row2, "missingSection", "Winter 2027", "Plan A")[0]).toBe("The server refused it: the advisor left out which section to change.");
    expect(failureSentences(row2, "unknownAction", "Winter 2027", "Plan A")[0]).toBe("The server refused it: it can only add, remove or swap a section.");
  });

  it("words a failed request, offering a second try only when it can help (PC-14)", () => {
    expect(requestFailure([row1], new ApiError({ kind: "timeout" }), "Plan A")).toEqual({
      sentence: "P1 wasn’t applied. The server didn’t answer in time. Plan A is unchanged.",
      canRetry: true,
    });
    const refused = requestFailure(
      [row1, row2],
      new ApiError({ kind: "validation", status: 400, code: "term_mismatch", serverMessage: "Proposed section doesn’t belong to this schedule’s term." }),
      "Plan A",
    );
    expect(refused).toEqual({
      sentence: "These changes weren’t applied. Proposed section doesn’t belong to this schedule’s term. Plan A is unchanged.",
      canRetry: false,
    });
  });

  it("offers a second try only for a change the server could not save, which says nothing against the change (m.5)", () => {
    expect(PROPOSAL_FAILURES.filter(mayPassOnRetry)).toEqual(["notSaved"]);
    expect(retryLabel(row2, false)).toBe("Try P2 again");
    expect(retryLabel(row2, true)).toBe("Applying P2…");
  });

  it.each([
    ["timeout", "The server didn’t answer in time."],
    ["network", "The connection dropped."],
    ["server", "The server had a problem."],
    ["rate_limited", "Too many requests at once."],
  ] as const)("words a second try that failed as a whole with %s, and offers another (m.5)", (kind, reason) => {
    expect(retryFailure(row2, new ApiError({ kind }), "Plan A")).toEqual({ sentence: `P2 still isn’t applied. ${reason} Plan A is as it was.`, canRetry: true });
  });

  it("offers no further try when the schedule is gone or the server refused the request outright", () => {
    expect(retryFailure(row2, new ApiError({ kind: "not_found", status: 404, serverMessage: "Schedule not found" }), "Plan A")).toEqual({
      sentence: "P2 still isn’t applied: Plan A no longer exists.",
      canRetry: false,
    });
    const refused = new ApiError({ kind: "validation", status: 400, code: "term_mismatch", serverMessage: "Proposed section doesn’t belong to this schedule’s term." });
    expect(retryFailure(row2, refused, "Plan A")).toEqual({
      sentence: "P2 still isn’t applied. Proposed section doesn’t belong to this schedule’s term. Plan A is as it was.",
      canRetry: false,
    });
  });

  it("says a schedule deleted since the card was drawn no longer exists, and ends server text as a sentence", () => {
    const gone = new ApiError({ kind: "not_found", status: 404, serverMessage: "Schedule not found" });
    expect(requestFailure([row1], gone, "Plan A")).toEqual({ sentence: "P1 wasn’t applied: Plan A no longer exists.", canRetry: false });
    expect(undoFailure({ kind: "failed", error: gone }, "Plan A")).toEqual({ sentence: "Undo didn’t go through: Plan A no longer exists.", canRetry: false });
    const unterminated = new ApiError({ kind: "conflict", status: 409, serverMessage: "Already in schedule" });
    expect(requestFailure([row1], unterminated, "Plan A").sentence).toBe("P1 wasn’t applied. Already in schedule. Plan A is unchanged.");
  });

  it("words an undo that did not go through", () => {
    expect(undoFailure({ kind: "refused" }, "Plan A").canRetry).toBe(false);
    expect(undoFailure({ kind: "partial" }, "Plan A").sentence).toBe("Undo only partly went through. Open Plan A to see where it stands.");
    expect(undoFailure({ kind: "failed", error: new ApiError({ kind: "network" }) }, "Plan A")).toEqual({
      sentence: "Undo didn’t go through. The connection dropped. Plan A still has the changes.",
      canRetry: true,
    });
  });

  it("closes with what happened to the schedule, and says so when nothing was applied, never 'Applied 0 changes' (map 7.3)", () => {
    expect(appliedSummary(0, "Plan A")).toBe("Plan A has no new conflicts.");
    expect(appliedSummary(1, "Plan A")).toBe("Plan A now has a new conflict.");
    expect(appliedSummary(2, "Plan A")).toBe("Plan A now has 2 new conflicts.");
    expect(noneApplied("Plan A")).toBe("No changes were applied. Plan A is unchanged.");
  });

  it("says what a full section in a proposal means, and how many watchlist slots are left (spec e, m.3)", () => {
    expect(fullSentence("LEC 003")).toBe("Full too, like LEC 003.");
    expect(fullSentence(null)).toBe("Full now: you can plan it, but there is no seat to enrol in until one opens.");
    expect(slotsLeft(4, 5)).toBe("1 of 5 watchlist slots left");
    expect(slotsLeft(0, 5)).toBe("5 of 5 watchlist slots left");
    expect(slotsLeft(5, 5)).toBe("Watchlist full: 5 of 5 sections. Stop watching one to watch this.");
  });

  it("prints the age of a reply’s seat counts once they are ten minutes old (BUG-45)", () => {
    const now = new Date(2026, 10, 20, 15, 30).getTime();
    expect(seatsAge(null, now)).toBeNull();
    expect(seatsAge(new Date(now - SEATS_FRESH_MS + 1000), now)).toBeNull();
    expect(seatsAge(new Date(2026, 10, 20, 15, 20), now)).toBe("at 15:20");
    expect(seatsAge(new Date(2026, 10, 16, 10, 23), now)).toBe("on 16 Nov");
  });

  it("dates an applied result", () => {
    const now = new Date(2026, 10, 20, 15, 30).getTime();
    expect(appliedWhen(now - 30_000, now)).toBe("just now");
    expect(appliedWhen(new Date(2026, 10, 20, 15, 24).getTime(), now)).toBe("at 15:24");
    expect(appliedWhen(new Date(2026, 10, 12, 9, 0).getTime(), now)).toBe("on 12 Nov");
  });
});
