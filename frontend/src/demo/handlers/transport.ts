import { HttpResponse } from "msw";
import type { ScenarioProfile } from "../scenarios";
import { internalServerError } from "./http";

/**
 * What the network and the server do to a request before its route runs: delays, outages and the
 * rate limiter. It runs inside each route, not as a catch-all handler: MSW treats a request that
 * any handler matched as handled, so a catch-all would hide calls to routes the demo does not
 * have, which must fail instead.
 */

/** The limiter's budget in the rate-limited scenario: small, so a page's normal burst trips it. */
export const RATE_LIMIT = { requests: 2, windowSeconds: 2 } as const;

/** `_get_route_category` from rate_limit.py. */
function rateCategory(path: string): string {
  if (path.includes("/api/chat")) return "chat";
  if (path.includes("/api/auth")) return "auth";
  if (path.includes("/api/schedules")) return "schedules";
  if (path.includes("/api/courses")) return path.includes("/sections") || path.includes("/seats") ? "sections" : "search";
  return "default";
}

/** The term gate needs this to render any page, so the outage scenarios leave it working. */
const isTermsRequest = (request: Request, path: string) => request.method === "GET" && path === "/api/terms";

/** 2 to 5 seconds, spread over requests without randomness so a run can be repeated. */
export function slowDelay(requestNumber: number): number {
  return 2_000 + ((requestNumber * 1_373) % 3_001);
}

interface TransportOptions {
  profile: () => ScenarioProfile;
  now: () => Date;
  sleep: (milliseconds: number) => Promise<void>;
}

interface Transport {
  /** The response the scenario forces on this request, or null to let its route answer. */
  intercept: (request: Request) => Promise<Response | null>;
  /** Forgets the request count and the limiter's windows. */
  reset: () => void;
}

export function createTransport({ profile, now, sleep }: TransportOptions): Transport {
  let requestCount = 0;
  let windows = new Map<string, number[]>();

  return {
    async intercept(request) {
      const path = new URL(request.url).pathname;
      const { latency, transport } = profile();
      requestCount += 1;
      if (latency === "slow") await sleep(slowDelay(requestCount));

      if (transport === "serverErrors" && !isTermsRequest(request, path)) return internalServerError();
      if (transport === "networkErrors" && !isTermsRequest(request, path)) return HttpResponse.error();
      if (transport !== "rateLimited") return null;

      const category = rateCategory(path);
      const time = now().getTime();
      const recent = (windows.get(category) ?? []).filter((at) => at > time - RATE_LIMIT.windowSeconds * 1000);
      if (recent.length >= RATE_LIMIT.requests) {
        windows.set(category, recent);
        return HttpResponse.json(
          { detail: `Rate limit exceeded. Max ${RATE_LIMIT.requests} requests per ${RATE_LIMIT.windowSeconds}s for ${category}.` },
          { status: 429, headers: { "Retry-After": String(RATE_LIMIT.windowSeconds) } },
        );
      }
      windows.set(category, [...recent, time]);
      return null;
    },
    reset() {
      requestCount = 0;
      windows = new Map();
    },
  };
}
