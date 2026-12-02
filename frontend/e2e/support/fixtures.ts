import { test as base, expect } from "@playwright/test";
import { DEFAULT_SCENARIO, type Scenario, SCENARIO_PARAM } from "../../src/demo/scenarios";

/** `path` with the scenario in its query string, keeping any query it already has. */
function withScenario(path: string, scenario: Scenario): string {
  const url = new URL(path, "http://demo.invalid");
  url.searchParams.set(SCENARIO_PARAM, scenario);
  return `${url.pathname}${url.search}${url.hash}`;
}

interface DemoFixtures {
  /** The demo scenario for the test. Set it for a file or a group with `test.use({ scenario: "sparse" })`. */
  scenario: Scenario;
  /**
   * Opens a path in the demo build in the test's scenario (or the one given) and waits until the
   * mock backend is running, so the first request of the page is already answered by it.
   */
  openDemo: (path: string, options?: { scenario?: Scenario }) => Promise<void>;
  /** Console errors and uncaught exceptions of the page so far. A test that expects none checks it is empty. */
  consoleErrors: string[];
}

export const test = base.extend<DemoFixtures>({
  scenario: [DEFAULT_SCENARIO, { option: true }],
  // The second argument is Playwright's `use`, renamed: React's hook rules claim that name.
  consoleErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await provide(errors);
  },
  openDemo: async ({ page, scenario }, provide) => {
    // A new student meets the product tour, a modal card over every /app page. Specs about the
    // pages start as a returning student who has seen it (the old app's flag, which the tour
    // imports); e2e/tour.spec.ts opens its pages itself.
    await page.addInitScript('if (localStorage.getItem("coursematch-tour-seen") === null) localStorage.setItem("coursematch-tour-seen", "true");');
    await provide(async (path, options = {}) => {
      await page.goto(withScenario(path, options.scenario ?? scenario));
      // Set by src/demo/start.ts once the mock service worker is running, before the app renders.
      await page.waitForFunction("window.__GQ_DEMO__ === true");
    });
  },
});

export { expect };
