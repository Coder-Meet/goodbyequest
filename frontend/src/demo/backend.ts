import type { HttpHandler } from "msw";
import { delay } from "msw";
import { DemoDb, type TermMemory } from "./db";
import { accountHandlers, systemHandlers, watchlistHandlers } from "./handlers/account";
import { chatHandlers } from "./handlers/chat";
import type { HandlerContext } from "./handlers/context";
import { courseHandlers, professorHandlers } from "./handlers/courses";
import { scheduleHandlers } from "./handlers/schedules";
import { createTransport } from "./handlers/transport";
import { DEFAULT_SCENARIO, type Scenario, scenarioProfile } from "./scenarios";

export interface DemoBackendOptions {
  scenario?: Scenario;
  /** The clock every timestamp, freshness check and rate window reads. */
  now?: () => Date;
  /** How the `slow` scenario waits. Tests pass a recorder instead of waiting. */
  sleep?: (milliseconds: number) => Promise<void>;
  /** Keeps each scenario's saved term across page reloads. Browsers pass one; Vitest starts fresh. */
  termMemory?: (scenario: Scenario) => TermMemory;
}

/**
 * The fake backend: MSW handlers for every route in api-contract.md, backed by an in-memory
 * database. The same handlers serve Vitest (msw/node) and demo builds (msw/browser). The handler
 * list is fixed; `reset()` swaps the data and the scenario underneath it.
 */
export interface DemoBackend {
  readonly handlers: readonly HttpHandler[];
  readonly scenario: () => Scenario;
  readonly db: () => DemoDb;
  /** Back to freshly seeded data, in the given scenario (the current one when omitted). */
  reset: (scenario?: Scenario) => void;
}

export function createDemoBackend({
  scenario = DEFAULT_SCENARIO,
  now = () => new Date(),
  sleep = (ms) => delay(ms),
  termMemory,
}: DemoBackendOptions = {}): DemoBackend {
  let current = scenario;
  const seed = () => new DemoDb(scenarioProfile(current), { now, termMemory: termMemory?.(current) });
  let db = seed();
  // Other students who signed in with their own address, each with an account of their own.
  const others = new Map<string, DemoDb>();
  const accountDb = (email: string | null) => {
    if (email === null) return db;
    const known = others.get(email);
    if (known !== undefined) return known;
    const fresh = new DemoDb(scenarioProfile(current), { now, email });
    others.set(email, fresh);
    return fresh;
  };
  const profile = () => scenarioProfile(current);
  const transport = createTransport({ profile, now, sleep });

  const context: HandlerContext = { db: () => db, accountDb, profile, intercept: transport.intercept };
  const handlers = [
    ...systemHandlers(context),
    ...accountHandlers(context),
    ...courseHandlers(context),
    ...professorHandlers(context),
    ...scheduleHandlers(context),
    ...chatHandlers(context),
    ...watchlistHandlers(context),
  ];

  return {
    handlers,
    scenario: () => current,
    db: () => db,
    reset: (next = current) => {
      current = next;
      db = seed();
      others.clear();
      transport.reset();
    },
  };
}
