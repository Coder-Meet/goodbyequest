import type { ApiAppliedChange, ApiScheduleProposal } from "@/api/schemas/schedules";
import { formatDayPattern, parseDayPattern, type Weekday } from "./dayPattern";
import { cleanLocation, type SectionLocation } from "./location";
import { meetingTime, normalizeSection, type Section, toRawLocation } from "./section";
import { blankToNull, personName } from "./text";

/** "unknown" is anything the model wrote that is not one of the three real actions. */
export type ProposalAction = "add" | "remove" | "swap" | "unknown";

const APPLICABLE_ACTIONS = ["add", "remove", "swap"] as const;

function toAction(raw: string): ProposalAction {
  return APPLICABLE_ACTIONS.find((action) => action === raw) ?? "unknown";
}

/** The section a swap takes out. Every field can be missing: the model fills in what it knows. */
export interface ReplacedSection {
  classNumber: number | null;
  code: string | null;
  instructor: string | null;
  days: Weekday[];
  time: { start: string; end: string } | null;
  location: SectionLocation;
}

/** A change to a schedule that the AI proposes and the student may apply. */
export interface ScheduleProposal {
  action: ProposalAction;
  /** The model's own word for a change GoodbyeQuest cannot make ("replace"), to name it; null for the three it can. */
  sentAs: string | null;
  courseId: string;
  courseTitle: string | null;
  credits: number | null;
  reason: string | null;
  /** The section to add, remove or swap in. Null when the AI gave no class number. */
  section: Section | null;
  /** For a swap, the section being replaced. Null for every other action. */
  replaces: ReplacedSection | null;
}

/** One change as POST /api/schedules/{id}/apply-changes takes it. */
export interface ApiScheduleChangeRequest {
  action: "add" | "remove" | "swap";
  course_id: string;
  section_id: number;
  old_section_id: number | null;
  // The rest is what the server falls back on where its own copy of the section is empty.
  section_code: string | null;
  professor: string | null;
  day_pattern: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  seats_current: number;
  seats_capacity: number;
}

function replacedSection(raw: ApiScheduleProposal): ReplacedSection {
  return {
    classNumber: raw.old_section_id,
    code: blankToNull(raw.old_section_code),
    instructor: personName(raw.old_professor),
    days: parseDayPattern(raw.old_day_pattern),
    // The same rule as the section it replaces, so the row never shows an impossible range.
    time: meetingTime(raw.old_start_time, raw.old_end_time),
    location: cleanLocation(raw.old_location),
  };
}

export function normalizeProposal(raw: ApiScheduleProposal): ScheduleProposal {
  const action = toAction(raw.action);
  return {
    action,
    sentAs: action === "unknown" ? raw.action : null,
    courseId: raw.course_id,
    courseTitle: blankToNull(raw.course_title),
    credits: raw.course_credits,
    reason: blankToNull(raw.reason),
    section: raw.section_id === null ? null : normalizeSection(raw.section_id, raw),
    replaces: action === "swap" ? replacedSection(raw) : null,
  };
}

/**
 * The proposal in the server's shape again, so it can be stored and validated on the way back
 * with `scheduleProposalSchema` (the chat overlay keeps proposals across reloads). Reading the
 * result with `normalizeProposal` gives back an equal proposal.
 */
export function toApiProposal(proposal: ScheduleProposal): ApiScheduleProposal {
  const { section, replaces } = proposal;
  return {
    action: proposal.sentAs ?? proposal.action,
    course_id: proposal.courseId,
    course_title: proposal.courseTitle,
    course_credits: proposal.credits,
    section_id: section?.classNumber ?? null,
    section_code: section?.code ?? null,
    professor: section?.instructor ?? null,
    day_pattern: section === null ? null : formatDayPattern(section.days),
    start_time: section?.time?.start ?? null,
    end_time: section?.time?.end ?? null,
    location: section === null ? null : toRawLocation(section.location),
    seats_current: section?.seats.enrolled ?? 0,
    seats_capacity: section?.seats.capacity ?? 0,
    old_section_id: replaces?.classNumber ?? null,
    old_section_code: replaces?.code ?? null,
    old_professor: replaces?.instructor ?? null,
    old_day_pattern: replaces === null ? null : formatDayPattern(replaces.days),
    old_start_time: replaces?.time?.start ?? null,
    old_end_time: replaces?.time?.end ?? null,
    old_location: replaces === null ? null : toRawLocation(replaces.location),
    reason: proposal.reason,
  };
}

/**
 * The request body for a proposal, or null when sending it could not change anything: the
 * server skips a change with no class number (and still reports it as a success), a swap
 * without the class number it replaces would only add, and an unknown action is never sent.
 */
export function toChangeRequest(proposal: ScheduleProposal): ApiScheduleChangeRequest | null {
  const { action, section } = proposal;
  const replacedClassNumber = proposal.replaces?.classNumber ?? null;
  if (action === "unknown" || section === null) return null;
  if (action === "swap" && replacedClassNumber === null) return null;
  return {
    action,
    course_id: proposal.courseId,
    section_id: section.classNumber,
    old_section_id: replacedClassNumber,
    section_code: section.code,
    professor: section.instructor,
    day_pattern: formatDayPattern(section.days),
    start_time: section.time?.start ?? null,
    end_time: section.time?.end ?? null,
    location: toRawLocation(section.location),
    seats_current: section.seats.enrolled,
    seats_capacity: section.seats.capacity,
  };
}

/** Whether Apply would send this proposal. */
export function canApplyProposal(proposal: ScheduleProposal): boolean {
  return toChangeRequest(proposal) !== null;
}

/** Why the server refused a change: its code since backend 5806acd, in the app's own words. */
export const PROPOSAL_FAILURES = ["termMismatch", "alreadyInSchedule", "notInSchedule", "missingSection", "unknownAction", "notSaved", "other"] as const;
export type ProposalFailure = (typeof PROPOSAL_FAILURES)[number];

const FAILURE_BY_CODE: Readonly<Record<string, ProposalFailure>> = {
  term_mismatch: "termMismatch",
  already_in_schedule: "alreadyInSchedule",
  not_in_schedule: "notInSchedule",
  missing_section: "missingSection",
  unknown_action: "unknownAction",
  not_saved: "notSaved",
};

/** What happened to one proposal when the student pressed Apply. */
export type ProposalResult =
  | { proposal: ScheduleProposal; outcome: "applied" }
  | { proposal: ScheduleProposal; outcome: "failed"; failure: ProposalFailure }
  /** Never sent: see `canApplyProposal`. */
  | { proposal: ScheduleProposal; outcome: "notApplicable" };

/**
 * Why a change failed, from the server's code (backend 5806acd). An older server sent only its
 * exception text, in which "term_mismatch" was the one thing worth reading; a code the app does not
 * know reads as "other". The server's own text is never shown.
 */
function failureOf(change: ApiAppliedChange | undefined): ProposalFailure {
  const known = change?.code === undefined ? undefined : FAILURE_BY_CODE[change.code];
  if (known !== undefined) return known;
  return change?.error?.includes("term_mismatch") === true ? "termMismatch" : "other";
}

/** What an Apply came to, read from the schedule because its answer could not be read. */
export interface ScheduleJudgement {
  results: ProposalResult[];
  /**
   * Whether the schedule now is exactly the schedule before with the applied changes made, and
   * nothing else: only then is each verdict sure enough to undo. Never when the schedule before is
   * unknown, or when something else on it changed meanwhile.
   */
  certain: boolean;
}

/** The class numbers a sent change adds and takes out; null for a change that is never sent. */
function sectionsMoved(proposal: ScheduleProposal): { added: number | null; removed: number | null } | null {
  if (!canApplyProposal(proposal) || proposal.section === null) return null;
  const { classNumber } = proposal.section;
  if (proposal.action === "remove") return { added: null, removed: classNumber };
  return { added: classNumber, removed: proposal.replaces?.classNumber ?? null };
}

/**
 * Why a change that did not happen was refused, as far as the schedule before tells (the server's
 * own reasons, backend `_check_change`): what it would add was there already, or what it would take
 * out was not.
 */
function refusalSeenBefore(moved: { added: number | null; removed: number | null }, before: ReadonlySet<number> | null): ProposalFailure {
  if (before === null) return "other";
  if (moved.removed !== null && !before.has(moved.removed)) return "notInSchedule";
  if (moved.added !== null && before.has(moved.added)) return "alreadyInSchedule";
  return "other";
}

const sameSections = (a: ReadonlySet<number>, b: ReadonlySet<number>) => a.size === b.size && [...a].every((classNumber) => b.has(classNumber));

/**
 * What each proposal came to after an Apply whose answer could not be read (the server applied what
 * it could and said so in a body this client failed to parse), judged from the schedule before the
 * Apply and the schedule read again after it. A change counts as applied only when it is what
 * changed: an add's section was absent and is now there, a remove's was there and is now gone, a
 * swap's new section came in and its old one went. Anything else reads as failed, never as applied:
 * an add of a section the student already had was refused, and an Undo of it would take away a
 * section they always had. With the schedule before unknown, the schedule after is all there is to
 * go by, and the judgement is not certain.
 */
export function judgeBySchedule(
  proposals: readonly ScheduleProposal[],
  before: ReadonlySet<number> | null,
  after: ReadonlySet<number>,
): ScheduleJudgement {
  const expected = new Set(before);
  const results = proposals.map((proposal): ProposalResult => {
    const moved = sectionsMoved(proposal);
    if (moved === null) return { proposal, outcome: "notApplicable" };
    const { added, removed } = moved;
    const cameIn = added === null || (after.has(added) && before?.has(added) !== true);
    const wentOut = removed === null || (!after.has(removed) && before?.has(removed) !== false);
    if (!cameIn || !wentOut) return { proposal, outcome: "failed", failure: refusalSeenBefore(moved, before) };
    if (removed !== null) expected.delete(removed);
    if (added !== null) expected.add(added);
    return { proposal, outcome: "applied" };
  });
  return { results, certain: before !== null && sameSections(expected, after) };
}

/**
 * Pairs each proposal with the server's verdict. The server answers once per change it was sent,
 * in order, and with HTTP 200 even when a change failed, so success is read per item. A change
 * the server did not answer for counts as failed.
 */
export function matchApplyResults(
  proposals: readonly ScheduleProposal[],
  applied: readonly ApiAppliedChange[],
): ProposalResult[] {
  let sent = 0;
  return proposals.map((proposal): ProposalResult => {
    if (!canApplyProposal(proposal)) return { proposal, outcome: "notApplicable" };
    const verdict = applied[sent];
    sent += 1;
    return verdict?.success === true
      ? { proposal, outcome: "applied" }
      : { proposal, outcome: "failed", failure: failureOf(verdict) };
  });
}
