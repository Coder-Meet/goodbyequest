import type { ScheduleProposal } from "@/domain";
import { listNames } from "../text/listNames";

/**
 * One proposal as the card shows it. Its number is its place in the reply and never changes, so
 * "P2" means the same change after P1 is removed (PC-09), in the card, the notes and the composer.
 */
export interface ProposalRow {
  /** The proposal's index in the reply. */
  index: number;
  /** "P" + this. */
  number: number;
  proposal: ScheduleProposal;
}

/**
 * Why a proposal is shown but never sent (PC-17; the data layer's `canApplyProposal`):
 * - `unsupported`: an action other than add, remove or swap;
 * - `noSection`: no class number, so the server could not tell which section;
 * - `noReplaced`: a swap that does not say which section it replaces.
 */
export type SkipReason = "unsupported" | "noSection" | "noReplaced";

export function skipReasonOf(proposal: ScheduleProposal): SkipReason | null {
  if (proposal.action === "unknown") return "unsupported";
  if (proposal.section === null) return "noSection";
  if (proposal.action === "swap" && (proposal.replaces?.classNumber ?? null) === null) return "noReplaced";
  return null;
}

/** The rows still on the card, in reply order. */
export function rowsOf(proposals: readonly ScheduleProposal[], removed: readonly number[]): ProposalRow[] {
  return proposals.flatMap((proposal, index) => (removed.includes(index) ? [] : [{ index, number: index + 1, proposal }]));
}

/** "P1", "P1 and P2", "P1, P2 and P4". */
export function rowNames(rows: readonly Pick<ProposalRow, "number">[]): string {
  return listNames(rows.map((row) => `P${row.number}`));
}
