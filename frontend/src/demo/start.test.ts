import { getResponse, passthrough } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDemoBackend, type DemoBackend } from "./backend";
import { DemoAuthProvider } from "./DemoAuthProvider";
import type { Scenario } from "./scenarios";
import { isProductionHost, SCENARIO_STORAGE_KEY, selectScenario, startDemoWith, termStorageKey, workerHandlers } from "./start";

const visit = (url: string) => {
  const { hostname, search } = new URL(url);
  vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, hostname, search });
};

function recorder() {
  const started: DemoBackend[] = [];
  const banners: Scenario[] = [];
  return {
    started,
    banners,
    dependencies: {
      startWorker: (backend: DemoBackend) => Promise.resolve(void started.push(backend)),
      mountBanner: (scenario: Scenario) => void banners.push(scenario),
    },
  };
}

afterEach(() => {
  delete window.__GQ_DEMO__;
});

describe("isProductionHost", () => {
  it.each(["goodbyequest.com", "www.goodbyequest.com", "WWW.GoodbyeQuest.com", "goodbyequest.com.", "www.goodbyequest.com."])(
    "is true for %s",
    (hostname) => {
      expect(isProductionHost(hostname)).toBe(true);
    },
  );

  it.each(["localhost", "127.0.0.1", "goodbyequest-git-rebuild.vercel.app", "demo.goodbyequest.com", "notgoodbyequest.com"])(
    "is false for %s",
    (hostname) => {
      expect(isProductionHost(hostname)).toBe(false);
    },
  );
});

describe("startDemoWith", () => {
  it.each(["https://www.goodbyequest.com/app/chat", "https://goodbyequest.com./"])(
    "refuses to start on the production site (%s) and leaves no trace: no worker, no banner, no flag",
    async (url) => {
      visit(url);
      const { started, banners, dependencies } = recorder();
      await expect(startDemoWith(dependencies)).rejects.toThrow("refuses to run on the production site");
      expect(started).toEqual([]);
      expect(banners).toEqual([]);
      expect(window.__GQ_DEMO__).toBeUndefined();
    },
  );

  it("starts the backend in the chosen scenario, shows the banner, marks the page and hands back the fake auth", async () => {
    visit("http://localhost:4173/app/courses?scenario=sparse");
    const { started, banners, dependencies } = recorder();
    const runtime = await startDemoWith(dependencies);
    expect(started.map((backend) => backend.scenario())).toEqual(["sparse"]);
    expect(banners).toEqual(["sparse"]);
    expect(window.__GQ_DEMO__).toBe(true);
    expect(runtime).toEqual({ AuthProvider: DemoAuthProvider });
  });

  it("keeps the scenario's saved term for the tab, so the backend a reload starts still has it", async () => {
    visit("http://localhost:4173/app/courses?scenario=sparse");
    const first = recorder();
    await startDemoWith(first.dependencies);
    first.started[0]?.db().saveSelectedTerm("1275");
    expect(window.sessionStorage.getItem(termStorageKey("sparse"))).toBe("1275");

    visit("http://localhost:4173/app/courses");
    const afterReload = recorder();
    await startDemoWith(afterReload.dependencies);
    expect(afterReload.started[0]?.db().account.user.selectedTerm).toBe("1275");

    // Another scenario starts from its own seeded term.
    visit("http://localhost:4173/app/courses?scenario=default");
    const otherScenario = recorder();
    await startDemoWith(otherScenario.dependencies);
    expect(otherScenario.started[0]?.db().account.user.selectedTerm).toBe(createDemoBackend().db().account.user.selectedTerm);
  });

  it("marks nothing when the worker fails to start", async () => {
    visit("http://localhost:4173/");
    const dependencies = { startWorker: () => Promise.reject(new Error("no service worker")), mountBanner: vi.fn() };
    await expect(startDemoWith(dependencies)).rejects.toThrow("no service worker");
    expect(window.__GQ_DEMO__).toBeUndefined();
    expect(dependencies.mountBanner).not.toHaveBeenCalled();
  });
});

describe("workerHandlers", () => {
  const ORIGIN = "http://127.0.0.1:4356";
  const respond = (method: string, url: string) => getResponse(workerHandlers(createDemoBackend()), new Request(url, { method }));
  const PASSTHROUGH = passthrough();
  const passesThrough = (response: Response | undefined) =>
    response?.status === PASSTHROUGH.status && [...response.headers].join() === [...PASSTHROUGH.headers].join();

  it.each([
    // What `vite --mode demo` serves the page: source modules, with and without a cache-busting query.
    `${ORIGIN}/src/api/hooks/terms.ts`,
    `${ORIGIN}/src/api/client.ts?t=1763560000000`,
    `${ORIGIN}/src/shell/AppRoute.tsx`,
    // What a demo build serves.
    `${ORIGIN}/assets/api-Ab12.js`,
    `${ORIGIN}/mockServiceWorker.js`,
  ])("sends %s to the network untouched", async (url) => {
    expect(passesThrough(await respond("GET", url))).toBe(true);
  });

  it("sends a module whose path fits a route's pattern to the network, before any route sees it", async () => {
    const url = `${ORIGIN}/src/api/courses/queries.ts`;
    // The course route alone would answer it.
    expect(await getResponse([...createDemoBackend().handlers], new Request(url))).toBeInstanceOf(Response);
    expect(passesThrough(await respond("GET", url))).toBe(true);
  });

  it("answers the backend's paths from the demo routes, on any origin", async () => {
    expect((await respond("GET", `${ORIGIN}/api/terms`))?.status).toBe(200);
    expect((await respond("GET", "http://localhost:8000/health"))?.status).toBe(200);
  });

  it("answers a backend path that no route has with FastAPI's 404 and a console error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await respond("POST", `${ORIGIN}/api/watchlist/test-notify`);
    expect(response?.status).toBe(404);
    expect(await response?.json()).toEqual({ detail: "Not Found" });
    expect(logged).toHaveBeenCalledWith("Demo backend: no handler for POST /api/watchlist/test-notify");
  });
});

describe("selectScenario", () => {
  it("uses ?scenario= and remembers it for the tab, so a reload without it keeps the scenario", () => {
    expect(selectScenario("?scenario=ai-limit")).toBe("ai-limit");
    expect(window.sessionStorage.getItem(SCENARIO_STORAGE_KEY)).toBe("ai-limit");
    expect(selectScenario("")).toBe("ai-limit");
    expect(selectScenario("?scenario=default")).toBe("default");
    expect(selectScenario("")).toBe("default");
  });

  it("falls back to the default, with a warning, for an unknown name", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(selectScenario("?scenario=chaos")).toBe("default");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown demo scenario "chaos"'));
  });

  it("ignores a remembered value that is not a scenario", () => {
    window.sessionStorage.setItem(SCENARIO_STORAGE_KEY, "chaos");
    expect(selectScenario("")).toBe("default");
  });
});
