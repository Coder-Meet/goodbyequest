import { type ApiError, type ApiErrorKind, userMessage } from "@/api";
import { sectionKindOf } from "@/components/common/Tag";
import type { ProposalFailure } from "@/domain";
import { formatClock, formatDate, pluralize } from "@/lib/format";
import { listNames } from "../text/listNames";
import type { Duplicate, Fit } from "./fit";
import type { UndoAttempt } from "./useApplyProposals";
import { type ProposalRow, rowNames, type SkipReason } from "./rows";
import { countWord, meetingParts, replacedLabel, typePlural, typeWord } from "./words";

/** The proposal card's sentences (DESIGN-SPEC i, Schedule and AI Chat; m.2, m.5, m.10; map 7.3). */

/** How long "just now" lasts. */
export const JUST_NOW_MS = 60_000;

/** "just now", "at 15:24", "on 12 Nov". */
export function appliedWhen(at: number, now: number): string {
  if (now - at < JUST_NOW_MS) return "just now";
  const then = new Date(at);
  return new Date(now).toDateString() === then.toDateString() ? `at ${formatClock(then)}` : `on ${formatDate(then)}`;
}

/** Seat counts in a reply older than this print their age ("57/81 Open at 10:23"). */
export const SEATS_FRESH_MS = 10 * 60_000;

/**
 * When a proposal's seat counts were read, once they are old enough to matter (BUG-45: a card kept
 * across reloads must not pass days-old seats off as current); null while they are fresh.
 */
export function seatsAge(proposedAt: Date | null, now: number): string | null {
  if (proposedAt === null || now - proposedAt.getTime() < SEATS_FRESH_MS) return null;
  return appliedWhen(proposedAt.getTime(), now);
}

const changes = (count: number) => `${count} ${pluralize(count, "change")}`;

/**
 * "Apply P1" for a card of one change, "Apply 2 changes" for more, and "Apply 1 change" when another
 * row is left out (spec e: "Apply P1"; m.10: "Apply 1 change" beside "P2 is left out.").
 */
export function applyLabel(applicable: readonly ProposalRow[], someLeftOut: boolean, pending: boolean): string {
  const [only] = applicable;
  const what = applicable.length === 1 && only !== undefined && !someLeftOut ? `P${only.number}` : changes(applicable.length);
  return pending ? `Applying ${what}…` : `Apply ${what}`;
}

/** "Undo P1", "Undo 2 changes". */
export function undoLabel(applied: readonly ProposalRow[], pending: boolean): string {
  if (pending) return "Undoing…";
  const [only] = applied;
  return applied.length === 1 && only !== undefined ? `Undo P${only.number}` : `Undo ${changes(applied.length)}`;
}

/** Why a row is shown but never sent (PC-17; m.10). */
export function skipSentence(row: ProposalRow, reason: SkipReason): string {
  const name = `P${row.number}`;
  switch (reason) {
    case "unsupported": {
      const sentAs = row.proposal.sentAs;
      const what = sentAs === null || sentAs.trim() === "" ? "The advisor sent a kind of change GoodbyeQuest can’t make." : `The advisor sent this as “${sentAs.trim()}”.`;
      return `${what} GoodbyeQuest can only add, remove or swap a section, so ${name} is left out and isn’t sent. Ask again if you still want it.`;
    }
    case "noSection":
      return `The advisor didn’t give a class number for this change, so ${name} is left out and isn’t sent.`;
    case "noReplaced":
      return `The advisor didn’t say which section this replaces, so ${name} is left out and isn’t sent.`;
  }
}

/** "P2 is left out.", "P2 and P3 are left out." */
export function leftOutNote(rows: readonly ProposalRow[]): string {
  return `${rowNames(rows)} ${rows.length === 1 ? "is" : "are"} left out.`;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

/**
 * "Applying P2 adds a conflict to Plan A.", or "a second conflict" when Plan A already has one
 * (copy deck), "2 more conflicts" for several on top of existing ones. `rows` are the rows that
 * clash; `added` counts the conflicts, one per pair of sections, so P1 and P2 clashing with each
 * other add one.
 */
export function clashNote(rows: readonly ProposalRow[], added: number, scheduleName: string, existingConflicts: number): string {
  const conflicts =
    added === 1
      ? existingConflicts === 0
        ? "a conflict"
        : `a ${ORDINALS[existingConflicts] ?? "further"} conflict`
      : `${added}${existingConflicts === 0 ? "" : " more"} conflicts`;
  return `Applying ${rowNames(rows)} adds ${conflicts} to ${scheduleName}.`;
}

/** "Fits Plan A: nothing else meets Tue Thu 13:00–14:20." (m.2) */
export function fitSentence(fit: Extract<Fit, { kind: "fits" }>, row: ProposalRow, scheduleName: string): string {
  const { days, time } = meetingParts(fit.section);
  const when = time === null ? days : `${days} ${time}`;
  const replaced = row.proposal.action === "swap" ? replacedLabel(row.proposal.replaces) : null;
  return replaced === null ? `Fits ${scheduleName}: nothing else meets ${when}.` : `Fits ${scheduleName} once ${replaced} goes: nothing else meets ${when}.`;
}

/**
 * "Plan A already has CS 341 LEC 001 and TUT 101. These are adds, not swaps, so applying both
 * leaves Plan A with two CS 341 lectures and two tutorials." (m.2)
 */
export function duplicateSentence(duplicate: Duplicate, scheduleName: string): string {
  const has = listNames(duplicate.existing.map((section, index) => (index === 0 ? `${duplicate.courseId} ${section.label}` : section.label)));
  const adds = duplicate.added.length;
  const lead = adds === 1 ? "This is an add, not a swap, so applying it" : `These are adds, not swaps, so applying ${adds === 2 ? "both" : "them"}`;
  const types = [...new Set(duplicate.added.map((section) => section.type))];
  const totals = types.map((type, index) => {
    const count = [...duplicate.existing, ...duplicate.added].filter((section) => section.type === type).length;
    return `${countWord(count)} ${index === 0 ? `${duplicate.courseId} ` : ""}${typePlural(type)}`;
  });
  return `${scheduleName} already has ${has}. ${lead} leaves ${scheduleName} with ${listNames(totals)}.`;
}

/** "You have no Winter 2027 schedule to apply these to. …" (m.10, PC-04) */
export function noScheduleSentence(termLabel: string, rowCount: number): string {
  return `You have no ${termLabel} schedule to apply ${rowCount === 1 ? "this" : "these"} to. Create one and the card applies to it. It is named ${termLabel}; rename it on the Schedule page.`;
}

/** The type of the section a swap would have replaced, in lower case ("tutorial"), when its code says. */
function replacedTypeWord(row: ProposalRow): string | null {
  const code = row.proposal.replaces?.code ?? null;
  return code === null || /^\d+$/.test(code) ? null : (typeWord(sectionKindOf(code))?.toLowerCase() ?? null);
}

/** The lower-case type a request for another section names: "tutorial", or "section". */
export function wantedTypeWord(row: ProposalRow): string {
  const type = row.proposal.section?.type ?? null;
  return typeWord(type)?.toLowerCase() ?? replacedTypeWord(row) ?? "section";
}

/** Why the server refused a change, in the app's words for the server's code (lead ruling 13j). */
function refusalReason(row: ProposalRow, failure: ProposalFailure, termLabel: string, scheduleName: string): string {
  const { proposal } = row;
  const label = proposal.section?.label ?? "that section";
  switch (failure) {
    case "termMismatch":
      return `The server refused it: when it checked, it found no class ${proposal.section?.classNumber ?? "with that number"} in ${termLabel} (term_mismatch). That happens when UW cancels a section after the advisor looked it up, or the advisor sent a wrong number.`;
    case "alreadyInSchedule":
      return `The server refused it: ${proposal.courseId} ${label} is already in ${scheduleName}.`;
    case "notInSchedule":
      return proposal.action === "remove"
        ? `The server refused it: ${proposal.courseId} ${label} isn’t in ${scheduleName} any more.`
        : `The server refused it: ${scheduleName} has no ${proposal.courseId} ${replacedLabel(proposal.replaces) ?? "section"} to replace.`;
    case "missingSection":
      return "The server refused it: the advisor left out which section to change.";
    case "unknownAction":
      return "The server refused it: it can only add, remove or swap a section.";
    case "notSaved":
      return "The server couldn’t save it this time, so it wrote nothing. A second try usually goes through.";
    case "other":
      return `The server refused it when it checked ${scheduleName} again.`;
  }
}

/**
 * Why a change was refused, and what is still true (m.5, `.prow__why`). Success is read per change
 * from `applied[].success` (PC-14). Since backend 5806acd every change is checked first and a refused
 * one writes nothing, so what it would have replaced or removed is still there.
 */
export function failureSentences(row: ProposalRow, failure: ProposalFailure, termLabel: string, scheduleName: string): string[] {
  const why = refusalReason(row, failure, termLabel, scheduleName);
  switch (row.proposal.action) {
    case "swap": {
      // The section to replace was not there (or was another course's): nothing to say is still true of it.
      if (failure === "notInSchedule") return [why];
      const kept = replacedLabel(row.proposal.replaces) ?? "The section it replaces";
      const type = replacedTypeWord(row);
      return [why, `${kept} is still in ${scheduleName}${type === null ? "" : `, so you still have a ${type}`}.`];
    }
    case "remove":
      if (failure === "notInSchedule") return [why];
      return [why, `${row.proposal.section?.label ?? "That section"} is still in ${scheduleName}.`];
    case "add":
    case "unknown":
      return [why, `Nothing was added to ${scheduleName}.`];
  }
}

/**
 * Whether a refused change may pass on a second try (m.5: "Try P2 again" instead of asking again):
 * the server could not save it, which says nothing against the change itself. Every other code
 * would be refused the same way again.
 */
export function mayPassOnRetry(failure: ProposalFailure): boolean {
  return failure === "notSaved";
}

/** "Try P2 again", and "Applying P2…" while it runs (m.5). */
export function retryLabel(row: ProposalRow, pending: boolean): string {
  return pending ? `Applying P${row.number}…` : `Try P${row.number} again`;
}

/** The request the composer gets from "Ask for another tutorial". */
export function askAgainRequest(row: ProposalRow, scheduleName: string): string {
  return `Can you find another ${row.proposal.courseId} ${wantedTypeWord(row)} that fits ${scheduleName}?`;
}

const RETRYABLE: Partial<Record<ApiErrorKind, string>> = {
  timeout: "The server didn’t answer in time.",
  network: "The connection dropped.",
  server: "The server had a problem.",
  rate_limited: "Too many requests at once.",
};

/** Server text such as "Schedule not found" ends a sentence like ours do. */
function asSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export interface RequestFailure {
  sentence: string;
  canRetry: boolean;
}

/**
 * One sentence for a request that failed as a whole (PC-14; m.5: "P1 wasn't applied. The server
 * didn't answer in time. Plan A is unchanged."). A failure that may pass on a second try offers it.
 * A schedule deleted since the card was drawn (404) is said as such; in chat the card then moves to
 * another of the term's schedules, so the sentence names the one that was tried.
 */
export function requestFailure(rows: readonly ProposalRow[], error: ApiError, scheduleName: string): RequestFailure {
  const subject = rows.length === 1 ? rowNames(rows) : "These changes";
  const verb = rows.length === 1 ? "wasn’t" : "weren’t";
  if (error.kind === "not_found") return { sentence: `${subject} ${verb} applied: ${scheduleName} no longer exists.`, canRetry: false };
  const retryable = RETRYABLE[error.kind];
  const reason = retryable ?? asSentence(userMessage(error));
  return { sentence: `${subject} ${verb} applied. ${reason} ${scheduleName} is unchanged.`, canRetry: retryable !== undefined };
}

/**
 * An apply the server took whose outcome this client could not read: neither its answer nor the
 * schedule (a backend change both share). Never "unchanged": the changes may well be in.
 * "Sent 2 changes to Plan A, but couldn’t read what came of them. Open Plan A to see what changed."
 */
export function unconfirmedSentence(changeCount: number, scheduleName: string): string {
  const what = changeCount === 1 ? "the change" : changes(changeCount);
  return `Sent ${what} to ${scheduleName}, but couldn’t read what came of ${changeCount === 1 ? "it" : "them"}. Open ${scheduleName} to see what changed.`;
}

/** The same for one refused change sent again ("Try P2 again"); trying once more would not tell either. */
export function retryUnconfirmed(row: ProposalRow, scheduleName: string): RequestFailure {
  return { sentence: `Sent P${row.number} again, but couldn’t read what came of it. Open ${scheduleName} to see whether it went in.`, canRetry: false };
}

/**
 * Why sending one refused change again failed as a whole (a timeout, a dropped connection), and
 * whether another try can help: "P2 still isn’t applied. The connection dropped. Plan A is as it was."
 */
export function retryFailure(row: ProposalRow, error: ApiError, scheduleName: string): RequestFailure {
  const name = `P${row.number}`;
  if (error.kind === "not_found") return { sentence: `${name} still isn’t applied: ${scheduleName} no longer exists.`, canRetry: false };
  const retryable = RETRYABLE[error.kind];
  return { sentence: `${name} still isn’t applied. ${retryable ?? asSentence(userMessage(error))} ${scheduleName} is as it was.`, canRetry: retryable !== undefined };
}

/** Why an undo did not go through, and whether trying again can help. */
export function undoFailure(attempt: Exclude<UndoAttempt, { kind: "undone" }>, scheduleName: string): RequestFailure {
  switch (attempt.kind) {
    case "refused":
      return { sentence: `Undo didn’t go through: the server refused it. ${scheduleName} still has the changes.`, canRetry: false };
    case "partial":
      return { sentence: `Undo only partly went through. Open ${scheduleName} to see where it stands.`, canRetry: false };
    case "unconfirmed":
      return { sentence: `Sent the undo to ${scheduleName}, but couldn’t read what came of it. Open ${scheduleName} to see where it stands.`, canRetry: false };
    case "failed": {
      if (attempt.error.kind === "not_found") return { sentence: `Undo didn’t go through: ${scheduleName} no longer exists.`, canRetry: false };
      const retryable = RETRYABLE[attempt.error.kind];
      return {
        sentence: `Undo didn’t go through. ${retryable ?? asSentence(userMessage(attempt.error))} ${scheduleName} still has the changes.`,
        canRetry: retryable !== undefined,
      };
    }
  }
}

/** The applied card's closing line. */
export function appliedSummary(newConflicts: number, scheduleName: string): string {
  if (newConflicts === 0) return `${scheduleName} has no new conflicts.`;
  return `${scheduleName} now has ${newConflicts === 1 ? "a new conflict" : `${newConflicts} new conflicts`}.`;
}

/** The one error of an apply the server refused in full (PC-14; map 7.3); the reasons sit under the rows. */
export function noneApplied(scheduleName: string): string {
  return `No changes were applied. ${scheduleName} is unchanged.`;
}

/**
 * What a full section in a proposal means (spec e: "Full too, like LEC 003." when the section a swap
 * takes out is full as well).
 */
export function fullSentence(fullLike: string | null): string {
  return fullLike === null ? "Full now: you can plan it, but there is no seat to enrol in until one opens." : `Full too, like ${fullLike}.`;
}

/** "1 of 5 watchlist slots left"; with every slot used, why Watch is off (spec m.3). */
export function slotsLeft(used: number, max: number): string {
  return used >= max ? `Watchlist full: ${max} of ${max} sections. Stop watching one to watch this.` : `${max - used} of ${max} watchlist slots left`;
}
