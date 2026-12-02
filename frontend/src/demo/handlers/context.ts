import type { DemoDb } from "../db";
import { accountOfToken } from "../demoSession";
import type { ScenarioProfile } from "../scenarios";
import { BackendError } from "./http";

/** What every handler reads. The data and the scenario change when the backend is reset. */
export interface HandlerContext {
  /** The demo student's data, and the catalogue every account shares. */
  db: () => DemoDb;
  /** One account's data, by the address its token names (`null` for the demo student). */
  accountDb: (email: string | null) => DemoDb;
  profile: () => ScenarioProfile;
  /** The scenario's network and server behaviour, applied before each route (see transport.ts). */
  intercept: (request: Request) => Promise<Response | null>;
}

type TokenCheck = { kind: "valid"; db: DemoDb } | { kind: "missing" } | { kind: "rejected"; error: BackendError };

/**
 * `get_current_user`. The demo accepts only demo tokens (see `demoTokenFor`), each naming its
 * account. Any other bearer value is not a JWT, which PyJWT reports as "Not enough segments". In the
 * expired-session scenario even a demo token is expired, however often the client refreshes it.
 */
function checkToken(context: HandlerContext, request: Request): TokenCheck {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (match === null) return { kind: "missing" };
  const account = accountOfToken(match[1] ?? "");
  if (account === undefined) {
    return { kind: "rejected", error: new BackendError(401, "Invalid token: Not enough segments", { "X-Token-Invalid": "true" }) };
  }
  if (context.profile().transport === "expiredSession") {
    return { kind: "rejected", error: new BackendError(401, "Token expired", { "X-Token-Expired": "true" }) };
  }
  return { kind: "valid", db: context.accountDb(account) };
}

/** For endpoints that need the user: that user's data. Throws the backend's 401. */
export function requireUser(context: HandlerContext, request: Request): DemoDb {
  const check = checkToken(context, request);
  if (check.kind === "missing") throw new BackendError(401, "Not authenticated");
  if (check.kind === "rejected") throw check.error;
  return check.db;
}

/** For `GET /api/terms`, where a bad or expired token quietly counts as no token: the signed-in user's data, or null. */
export function signedInAccount(context: HandlerContext, request: Request): DemoDb | null {
  const check = checkToken(context, request);
  return check.kind === "valid" ? check.db : null;
}

/** How long the agent takes to load after a restart, in the warming-up scenario. */
export const AGENT_WARM_UP_MS = 15_000;

/** Whether the chat agent has loaded. Until it has, chat answers with the warm-up reply and /health says "degraded". */
export function isAgentReady(context: HandlerContext): boolean {
  const db = context.db();
  return context.profile().chatAgent === "ready" || db.now().getTime() - db.startedAtMs >= AGENT_WARM_UP_MS;
}
