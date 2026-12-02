/**
 * The demo scenarios (FRONTEND-MAP 5.12). This module imports nothing, so Playwright can load it
 * in Node as well as the app in a browser.
 */
export const SCENARIOS = [
  "default",
  "empty",
  "sparse",
  "posted",
  "errors",
  "slow",
  "offline-ish",
  "ai-limit",
  "rate-limited",
  "schedule-ai-down",
  "apply-partial",
  "expired-session",
  "warming-up",
  "ai-error",
  "ai-timeout",
  "ai-step-limit",
] as const;

export type Scenario = (typeof SCENARIOS)[number];

export const DEFAULT_SCENARIO: Scenario = "default";

/** `?scenario=<name>` selects a scenario in a demo build. */
export const SCENARIO_PARAM = "scenario";

/** What a scenario changes. Handlers and the store read these switches, never the scenario name. */
export interface ScenarioProfile {
  /**
   * `live`: term 1271 as production returned it on the evening of 2026-11-19 (UW's codes, real days,
   * times and dates; rooms and instructors not posted yet), plus a second open term. `posted`: the
   * same, with rooms and instructors posted for four courses (invented). `sparse`: what production
   * returned on the morning of 2026-11-19, before the repair (numeric codes, no dates), one term.
   */
  catalog: "live" | "posted" | "sparse";
  /** The signed-in student's saved data. */
  account: "returning" | "new" | "atLimits";
  transport: "ok" | "serverErrors" | "networkErrors" | "rateLimited" | "expiredSession";
  latency: "normal" | "slow";
  chatAgent: "ready" | "warmingUp";
  /**
   * How the agent's turns end, as the reworked backend reports them (HTTP 200 with `status`):
   * `firstFails` / `firstTimesOut` end the first chat turn and the first Schedule AI turn with
   * "error" / "timeout" (stored, counted against nothing) and answer the rest; `stepLimit` ends
   * every chat turn at the step limit, with its answer.
   */
  aiTurns: "answered" | "firstFails" | "firstTimesOut" | "stepLimit";
  scheduleAi: "working" | "down";
  applyChanges: "asRequested" | "firstAdditionFails";
}

const BASELINE: ScenarioProfile = {
  catalog: "live",
  account: "returning",
  transport: "ok",
  latency: "normal",
  chatAgent: "ready",
  aiTurns: "answered",
  scheduleAi: "working",
  applyChanges: "asRequested",
};

const PROFILES: Record<Scenario, ScenarioProfile> = {
  default: BASELINE,
  /** A new student: no schedules, threads, watches, usage or saved term. */
  empty: { ...BASELINE, account: "new" },
  /** Term-1271 data as captured before the repair: "TBA" instructors, "UW U" rooms, no dates, numeric section codes, one term. */
  sparse: { ...BASELINE, catalog: "sparse" },
  /** Rooms and instructors posted for CS 341, CS 479, ECON 101 and MATH 135, as later in the term: room cells and walks have something to show. */
  posted: { ...BASELINE, catalog: "posted" },
  /** Every request except GET /api/terms answers 500 with the plain-text body, so pages get past the term gate. */
  errors: { ...BASELINE, transport: "serverErrors" },
  /** Every API response takes 2 to 5 seconds. */
  slow: { ...BASELINE, latency: "slow" },
  /** Every request except GET /api/terms fails before a response arrives. */
  "offline-ish": { ...BASELINE, transport: "networkErrors" },
  /**
   * 30 chat and 30 Schedule AI threads (one of each kind locked, one chat thread with one message
   * left) and $4.9999 spent, so the first AI reply crosses the $5.00 cap and every later AI call
   * answers `ai_spending_limit`. Each of the object-detail 429s is reachable.
   */
  "ai-limit": { ...BASELINE, account: "atLimits" },
  /** The rate limiter that production does not mount, mounted with a budget of 2 requests per 2 s per category. */
  "rate-limited": { ...BASELINE, transport: "rateLimited" },
  /**
   * Schedule AI saves the message and an error reply, then answers 500: the live backend's BE-01,
   * and the shape of any 5xx the reworked one can still answer (its database busy, 503).
   */
  "schedule-ai-down": { ...BASELINE, scheduleAi: "down" },
  /** Apply-changes answers 200, but the first change that adds a section fails as a term mismatch. */
  "apply-partial": { ...BASELINE, applyChanges: "firstAdditionFails" },
  /** Every authenticated request answers 401 "Token expired", also after a token refresh. */
  "expired-session": { ...BASELINE, transport: "expiredSession" },
  /** The chat agent is still loading for the first 15 seconds: messages get the warm-up reply (`status: "not_ready"`). */
  "warming-up": { ...BASELINE, chatAgent: "warmingUp" },
  /** The first chat turn and the first Schedule AI turn fail (200, `status: "error"`, stored); later ones are answered. */
  "ai-error": { ...BASELINE, aiTurns: "firstFails" },
  /** The first chat turn and the first Schedule AI turn hit the server's deadline (200, `status: "timeout"`, stored). */
  "ai-timeout": { ...BASELINE, aiTurns: "firstTimesOut" },
  /** Every chat turn stops at the agent's step limit and still answers (`status: "step_limit"`). */
  "ai-step-limit": { ...BASELINE, aiTurns: "stepLimit" },
};

function isScenario(value: string): value is Scenario {
  return (SCENARIOS as readonly string[]).includes(value);
}

/** The scenario with that name, or null for anything else. */
export function parseScenario(value: string | null | undefined): Scenario | null {
  return typeof value === "string" && isScenario(value) ? value : null;
}

export function scenarioProfile(scenario: Scenario): ScenarioProfile {
  return PROFILES[scenario];
}
