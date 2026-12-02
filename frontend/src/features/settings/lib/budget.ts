import type { UsedOfLimit } from "@/domain";
import { formatCount } from "@/lib/format";

/**
 * The AI budget as Settings draws it (checklist ST-06 to ST-08, BUG-50). Up to half used is plain;
 * over half is still plain, with "Over half used"; over 80% is the caution (amber) and at the limit
 * it is reached (red). A limit of 0 or less leaves nothing to spend, so it counts as reached.
 */
type BudgetLevel = "normal" | "caution" | "high" | "reached";

export interface Budget {
  level: BudgetLevel;
  /** How much of the meter to fill, from 0 to 1. */
  share: number;
  /** Whole cents. Rounded down, so the page never says more was spent, or is left, than really is. */
  spentCents: number;
  leftCents: number;
  limitCents: number;
  /** Something was spent, but less than a cent, so "$0.00" alone would read as nothing. */
  spentUnderACent: boolean;
}

const CAUTION_ABOVE = 0.5;
const HIGH_ABOVE = 0.8;

/**
 * Dollars to whole cents, rounded down. The server sends four decimals, so the value is first
 * rounded to those: 0.29 is 28.999999999999996 cents in floating point, and must still be 29.
 */
export function toCents(usd: number): number {
  const hundredthsOfACent = Math.round(usd * 10_000);
  return Math.max(0, Math.floor(hundredthsOfACent / 100));
}

/** 441 → "$4.41". */
export function formatUsd(cents: number): string {
  return `$${formatCount(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
}

/** How much of a meter `used` out of `limit` fills: 0 to 1, and full when there is no limit to fill. */
export function shareOf({ used, limit }: UsedOfLimit): number {
  if (limit <= 0) return 1;
  return Math.min(1, Math.max(0, used / limit));
}

export function budgetLevel({ used, limit }: UsedOfLimit): BudgetLevel {
  // A limit of 0 is reached by spending nothing, so the ratio below never divides by zero.
  if (used >= limit) return "reached";
  const ratio = used / limit;
  if (ratio > HIGH_ABOVE) return "high";
  if (ratio > CAUTION_ABOVE) return "caution";
  return "normal";
}

export function toBudget(spend: UsedOfLimit & { remaining: number }): Budget {
  const spentCents = toCents(spend.used);
  return {
    level: budgetLevel(spend),
    share: shareOf(spend),
    spentCents,
    leftCents: toCents(spend.remaining),
    limitCents: toCents(spend.limit),
    spentUnderACent: spend.used > 0 && spentCents === 0,
  };
}
