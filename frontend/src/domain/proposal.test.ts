import { describe, expect, it } from "vitest";
import { chatResponseSchema } from "@/api/schemas/chat";
import { aiAssistResponseSchema, applyChangesResponseSchema, scheduleProposalSchema } from "@/api/schemas/schedules";
import withProposals from "@/demo/fixtures/authed/chat-message-response-with-schedule-proposals.json";
import assist from "@/demo/fixtures/authed/schedule-ai-assist-response.json";
import applied from "@/demo/fixtures/authed/schedule-apply-changes-response.json";
import chat from "@/demo/fixtures/chat.json";
import {
  canApplyProposal,
  judgeBySchedule,
  matchApplyResults,
  normalizeProposal,
  type ScheduleProposal,
  toApiProposal,
  toChangeRequest,
} from "./proposal";

const chatProposals = chatResponseSchema.parse(withProposals).schedule_proposals.map(normalizeProposal);
const [swap] = aiAssistResponseSchema.parse(assist).proposed_changes.map(normalizeProposal);

function only<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("The fixture is missing an item");
  return value;
}

describe("normalizeProposal", () => {
  it("normalises an add with the same section rules as every page", () => {
    expect(chatProposals[0]).toMatchObject({
      action: "add",
      courseId: "CS 341",
      courseTitle: "Algorithms",
      replaces: null,
      section: { classNumber: 5891, label: "Sec 3", type: null, days: [2, 4], instructor: null, location: { kind: "tba" } },
    });
  });

  it("describes what a swap replaces", () => {
    expect(swap).toMatchObject({
      action: "swap",
      section: { classNumber: 6237 },
      replaces: { classNumber: 8503, code: "3", days: [1, 3], time: { start: "16:00", end: "17:20" }, location: { kind: "tba" } },
    });
    expect(swap?.reason).toMatch(/^Section 2/);
  });

  it("gives the replaced section no time when its end is not after its start", () => {
    const [raw] = aiAssistResponseSchema.parse(assist).proposed_changes;
    if (raw === undefined) throw new Error("The fixture has a swap");
    expect(normalizeProposal({ ...raw, old_start_time: "17:20", old_end_time: "16:00" }).replaces?.time).toBeNull();
    expect(normalizeProposal({ ...raw, old_start_time: "16:00", old_end_time: "16:00" }).replaces?.time).toBeNull();
  });

  it("reads an action the model made up as unknown, which is never applied (PC-17)", () => {
    const [drop] = chat["POST /api/chat/message (unknown proposal action, crashes the current card)"].schedule_proposals;
    const raw = scheduleProposalSchema.parse({ ...drop, old_section_id: null, old_section_code: null, old_professor: null, old_day_pattern: null, old_start_time: null, old_end_time: null, old_location: null });
    const proposal = normalizeProposal(raw);
    expect(proposal).toMatchObject({ action: "unknown", reason: null });
    expect(canApplyProposal(proposal)).toBe(false);
  });
});

describe("toChangeRequest", () => {
  it("sends a swap with the class number it replaces", () => {
    expect(toChangeRequest(only(swap))).toMatchObject({ action: "swap", course_id: "CS 479", section_id: 6237, old_section_id: 8503 });
  });

  it("does not send what could not change anything", () => {
    const add = only(chatProposals[0]);
    const noSection: ScheduleProposal = { ...add, section: null };
    const swapProposal = only(swap);
    if (swapProposal.replaces === null) throw new Error("The fixture’s swap replaces nothing");
    const swapWithoutTarget: ScheduleProposal = { ...swapProposal, replaces: { ...swapProposal.replaces, classNumber: null } };
    expect(toChangeRequest(noSection)).toBeNull();
    expect(toChangeRequest(swapWithoutTarget)).toBeNull();
    expect(canApplyProposal(add)).toBe(true);
  });
});

describe("toApiProposal", () => {
  it.each([...chatProposals.map((proposal) => [proposal.action, proposal] as const), ["swap", only(swap)] as const])(
    "round-trips a stored %s proposal through the schema",
    (_action, proposal) => {
      const stored: unknown = JSON.parse(JSON.stringify(toApiProposal(proposal)));
      expect(normalizeProposal(scheduleProposalSchema.parse(stored))).toEqual(proposal);
    },
  );

  it("stores a proposal with no section", () => {
    const proposal: ScheduleProposal = { ...only(chatProposals[0]), action: "remove", section: null };
    expect(normalizeProposal(scheduleProposalSchema.parse(toApiProposal(proposal)))).toEqual(proposal);
  });
});

describe("matchApplyResults (PC-14)", () => {
  it("pairs each sent proposal with the server’s verdict, in order", () => {
    const results = matchApplyResults([only(swap)], applyChangesResponseSchema.parse(applied).applied);
    expect(results).toEqual([{ proposal: swap, outcome: "applied" }]);
  });

  it("reads per change: a 200 can carry failures, and a term mismatch is told apart", () => {
    const [first, second] = chatProposals;
    const unknown: ScheduleProposal = { ...only(first), action: "unknown" };
    const results = matchApplyResults(
      [only(first), unknown, only(second), only(swap)],
      [
        { action: "add", course_id: "CS 341", success: false, error: "400: {'error': 'term_mismatch', 'message': \"Propo" },
        { action: "add", course_id: "CS 341", success: false, error: "Internal error" },
      ],
    );
    expect(results.map((result) => (result.outcome === "failed" ? `failed:${result.failure}` : result.outcome))).toEqual([
      "failed:termMismatch",
      "notApplicable",
      "failed:other",
      "failed:other",
    ]);
  });

  it("reads why from the server’s code since backend 5806acd, and a code it does not know as other", () => {
    const [first] = chatProposals;
    const codes = ["term_mismatch", "already_in_schedule", "not_in_schedule", "missing_section", "unknown_action", "not_saved", "rate_limited"];
    const results = matchApplyResults(
      codes.map(() => only(first)),
      codes.map((code) => ({ action: "add", course_id: "CS 341", success: false, error: "A sentence the app never shows.", code })),
    );
    expect(results.map((result) => (result.outcome === "failed" ? result.failure : result.outcome))).toEqual([
      "termMismatch",
      "alreadyInSchedule",
      "notInSchedule",
      "missingSection",
      "unknownAction",
      "notSaved",
      "other",
    ]);
  });

  it("keeps the model’s own word for an action it cannot make, and writes it back for storage", () => {
    const raw = { ...only(aiAssistResponseSchema.parse(assist).proposed_changes[0]), action: "replace" };
    const proposal = normalizeProposal(raw);
    expect(proposal).toMatchObject({ action: "unknown", sentAs: "replace", replaces: null });
    expect(toApiProposal(proposal).action).toBe("replace");
    expect(normalizeProposal({ ...raw, action: "swap" }).sentAs).toBeNull();
  });

  it("counts only the proposals that were sent when pairing verdicts, not their place in the list", () => {
    const [first] = chatProposals;
    const unknown: ScheduleProposal = { ...only(first), action: "unknown" };
    const results = matchApplyResults([unknown, only(first)], [{ action: "add", course_id: "CS 341", success: true }]);
    expect(results.map((result) => result.outcome)).toEqual(["notApplicable", "applied"]);
  });
});

/**
 * An Apply whose answer could not be read, judged from the schedule before it and the schedule read
 * after it (frontend review 2, 2026-12-01). An add is applied only when its section came in, a
 * remove only when its section went, a swap only when both did; an Undo is safe only when the
 * judgement is certain.
 */
describe("judgeBySchedule", () => {
  const add = only(chatProposals[0]); // CS 341 class 5891
  const remove: ScheduleProposal = { ...add, action: "remove" };
  const swapIn = only(swap); // 8503 out, 6237 in
  const verdicts = (judgement: ReturnType<typeof judgeBySchedule>) =>
    judgement.results.map((result) => (result.outcome === "failed" ? `failed:${result.failure}` : result.outcome));

  it("counts an add as applied when its section was absent before and is there now", () => {
    expect(judgeBySchedule([add], new Set([5607]), new Set([5607, 5891]))).toEqual({ results: [{ proposal: add, outcome: "applied" }], certain: true });
  });

  it("never counts an add of a section the student already had as applied, so no Undo can take that section away", () => {
    const judgement = judgeBySchedule([add], new Set([5607, 5891]), new Set([5607, 5891]));
    expect(verdicts(judgement)).toEqual(["failed:alreadyInSchedule"]);
    // Nothing changed, as nothing was applied: certain, with nothing to undo.
    expect(judgement.certain).toBe(true);
  });

  it("reads a refused remove as failed: the section is still there, or was never there", () => {
    expect(verdicts(judgeBySchedule([remove], new Set([5891]), new Set([5891])))).toEqual(["failed:other"]);
    expect(verdicts(judgeBySchedule([remove], new Set([5607]), new Set([5607])))).toEqual(["failed:notInSchedule"]);
    expect(verdicts(judgeBySchedule([remove], new Set([5607, 5891]), new Set([5607])))).toEqual(["applied"]);
  });

  it("counts a swap only when its new section came in and its old one went", () => {
    expect(judgeBySchedule([swapIn], new Set([8503, 5607]), new Set([6237, 5607]))).toEqual({ results: [{ proposal: swapIn, outcome: "applied" }], certain: true });
    expect(verdicts(judgeBySchedule([swapIn], new Set([8503]), new Set([8503])))).toEqual(["failed:other"]);
    // Its new section was there already, or its old one was not: the server refuses both (backend `_check_change`).
    expect(verdicts(judgeBySchedule([swapIn], new Set([8503, 6237]), new Set([8503, 6237])))).toEqual(["failed:alreadyInSchedule"]);
    expect(verdicts(judgeBySchedule([swapIn], new Set([5607]), new Set([5607, 6237])))).toEqual(["failed:notInSchedule"]);
  });

  it("is not certain when the schedule before is unknown: the schedule after is all there is to go by", () => {
    const judgement = judgeBySchedule([add, remove], null, new Set([5891]));
    expect(verdicts(judgement)).toEqual(["applied", "failed:other"]);
    expect(judgement.certain).toBe(false);
  });

  it("is not certain when something else on the schedule changed too, though the change it made stands", () => {
    // 5607 left the schedule, which no change here did: another tab, or a stale copy.
    const judgement = judgeBySchedule([add], new Set([5607]), new Set([5891]));
    expect(verdicts(judgement)).toEqual(["applied"]);
    expect(judgement.certain).toBe(false);
  });

  it("leaves a change that is never sent out of the judgement", () => {
    const unknown: ScheduleProposal = { ...add, action: "unknown" };
    expect(judgeBySchedule([unknown], new Set(), new Set())).toEqual({ results: [{ proposal: unknown, outcome: "notApplicable" }], certain: true });
  });
});
