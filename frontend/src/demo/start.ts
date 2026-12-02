import { http, type HttpHandler, HttpResponse, passthrough } from "msw";
import type { AuthProviderComponent } from "@/auth/types";
import { safeSessionStorage } from "@/stores/storage";
import { createDemoBackend, type DemoBackend } from "./backend";
import type { TermMemory } from "./db";
import { mountDemoBanner } from "./DemoBanner";
import { DemoAuthProvider } from "./DemoAuthProvider";
import { DEFAULT_SCENARIO, parseScenario, type Scenario, SCENARIO_PARAM } from "./scenarios";

declare global {
  interface Window {
    /** Set once demo mode has started. scripts/check-no-demo.mjs fails a production build that contains this name. */
    __GQ_DEMO__?: true;
  }
}

export interface DemoRuntime {
  /** The fake session. It also publishes the fake email-code flow, as the Clerk provider does its own. */
  AuthProvider: AuthProviderComponent;
}

/** The live site. Demo mode must never run here, whatever else went wrong upstream. */
const PRODUCTION_HOSTS: ReadonlySet<string> = new Set(["goodbyequest.com", "www.goodbyequest.com"]);

export function isProductionHost(hostname: string): boolean {
  // "goodbyequest.com." (the fully qualified form, with its root dot) is the same site.
  return PRODUCTION_HOSTS.has(hostname.toLowerCase().replace(/\.+$/, ""));
}

/** The tab keeps its scenario across reloads and in-app navigation, which drop the query string. */
export const SCENARIO_STORAGE_KEY = "gq-demo:scenario";

/** Each scenario's saved term, kept for the tab like the scenario (see `TermMemory`). */
export function termStorageKey(scenario: Scenario): string {
  return `gq-demo:${scenario}:term`;
}

function tabTermMemory(scenario: Scenario): TermMemory {
  const key = termStorageKey(scenario);
  return {
    read: () => safeSessionStorage.get(key),
    write: (code) => {
      safeSessionStorage.set(key, code);
    },
  };
}

/**
 * `?scenario=<name>` picks the scenario and is remembered for the tab; without it the remembered
 * one (or the default) applies. An unknown name falls back to the default, with a warning.
 */
export function selectScenario(search: string): Scenario {
  const requested = new URLSearchParams(search).get(SCENARIO_PARAM);
  if (requested !== null) {
    const scenario = parseScenario(requested);
    if (scenario === null) console.warn(`Unknown demo scenario "${requested}"; using "${DEFAULT_SCENARIO}".`);
    safeSessionStorage.set(SCENARIO_STORAGE_KEY, scenario ?? DEFAULT_SCENARIO);
    return scenario ?? DEFAULT_SCENARIO;
  }
  return parseScenario(safeSessionStorage.get(SCENARIO_STORAGE_KEY)) ?? DEFAULT_SCENARIO;
}

/**
 * The backend's paths: `/health` and everything under `/api/`. Any origin counts, since the client
 * may call an absolute API URL; Vite's source modules (`/src/api/…`) do not.
 */
function isBackendPath(pathname: string): boolean {
  return pathname === "/health" || pathname.startsWith("/api/");
}

/**
 * The service worker sees every request the page makes, the modules `vite --mode demo` serves
 * included. The routes accept any prefix before `/api/` (to match any origin), so some of those
 * modules would fit one: `/src/api/courses/x.ts` fits the course route. Everything that is not a
 * backend path (the app's files, fonts, third parties) therefore goes to the network before any
 * route is tried.
 */
const notBackend = http.all(({ request }) => !isBackendPath(new URL(request.url).pathname), () => passthrough());

/**
 * A backend path no demo route answers: a route the demo lacks, or one the UI must never call.
 * It gets FastAPI's own 404 and a console error (which the e2e smoke checks fail on), and it never
 * reaches the network. (The worker does let through the requests of a page that is unloading; the
 * demo's servers hold those, see `holdBackendRequests` in scripts/demo-public-plugin.ts.)
 */
const unknownBackendRoute = http.all("*", ({ request }) => {
  console.error(`Demo backend: no handler for ${request.method} ${new URL(request.url).pathname}`);
  return HttpResponse.json({ detail: "Not Found" }, { status: 404 });
});

/**
 * What the browser's worker serves, in order. Vitest uses `backend.handlers` alone, so that a
 * request no route answers fails the test that made it.
 */
export function workerHandlers(backend: DemoBackend): HttpHandler[] {
  return [notBackend, ...backend.handlers, unknownBackendRoute];
}

/** The browser side effects, kept apart so the start sequence can be tested in jsdom. */
interface DemoStartDependencies {
  startWorker: (backend: DemoBackend) => Promise<void>;
  mountBanner: (scenario: Scenario) => void;
}

const browserDependencies: DemoStartDependencies = {
  startWorker: async (backend) => {
    const { setupWorker } = await import("msw/browser");
    // Every request is answered by one of these handlers, so none is ever "unhandled".
    await setupWorker(...workerHandlers(backend)).start({ quiet: true, serviceWorker: { url: "/mockServiceWorker.js" } });
  },
  mountBanner: mountDemoBanner,
};

/**
 * Starts the fake backend for the chosen scenario and hands back the fake auth. Refuses the
 * production hosts before doing anything (the last of the five guards in FRONTEND-MAP 5.12).
 */
export async function startDemoWith({ startWorker, mountBanner }: DemoStartDependencies): Promise<DemoRuntime> {
  if (isProductionHost(window.location.hostname)) throw new Error("Demo mode refuses to run on the production site.");
  const scenario = selectScenario(window.location.search);
  await startWorker(createDemoBackend({ scenario, termMemory: tabTermMemory }));
  window.__GQ_DEMO__ = true;
  mountBanner(scenario);
  return { AuthProvider: DemoAuthProvider };
}

/** Called only by src/main.tsx, and only in a build made with `--mode demo`. */
export function startDemo(): Promise<DemoRuntime> {
  return startDemoWith(browserDependencies);
}
