import { safeStorage } from "./storage";

/**
 * Shared helpers for the readers of what the old app stored (`legacyMigration.ts`,
 * `legacyScheduleMigration.ts`). Kept apart so the entry chunk, which needs only the term reader,
 * does not carry the schedule page's readers.
 */

/** "1YYT": the year after 1900 and the season (1 winter, 5 spring, 9 fall). */
export const TERM_CODE = /^1\d{2}[159]$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/** Reads a JSON key, returning the value only when it parsed. */
export function readJson(key: string): unknown {
  const stored = safeStorage.getJson(key);
  return stored.kind === "value" ? stored.value : undefined;
}

/** What the old app stored, in the groups that are carried over. */
export type LegacyGroup = "term" | "tour" | "course-colours" | "schedule-ui";

/**
 * Says, per browser, that a group has been carried over. Outside every `gq:` key, so neither
 * sign-out nor "Reset saved data" deletes it, and the old values, which both leave in place for a
 * rollback, are never handed out a second time.
 */
const importedKey = (group: LegacyGroup) => `gq-legacy-imported:${group}`;

/** Marks a group as carried over, so no store imports it (again). */
export function markImported(group: LegacyGroup): void {
  safeStorage.set(importedKey(group), "1");
}

/**
 * Hands the old app's value to the first store that asks on this browser, and null to every later
 * one, so the first account to load the store after the upgrade inherits it and nobody else does.
 * The old keys themselves stay where they are: after a rollback to the previous deployment, the old
 * app finds what it stored.
 */
export function importOnce<T>(group: LegacyGroup, read: () => T | null): T | null {
  if (safeStorage.get(importedKey(group)) !== null) return null;
  markImported(group);
  return read();
}
