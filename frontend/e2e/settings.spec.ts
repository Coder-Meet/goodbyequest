import type { Locator, Page } from "@playwright/test";
import { goInApp } from "./support/app";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * Settings (map 2.15, ST-01 to ST-19) in the demo build: what each group shows, the term switch,
 * the theme, the usage states, the links, the tour, sign-out, the keyboard, a 360px phone and axe
 * in both themes.
 */

const SETTINGS = "/app/settings";
const SWITCHED = "Switched to Spring 2027. Course data will now show sections for this term.";

/** A group of the page; the rail has a "Theme" region and radio group of its own. */
const region = (page: Page, name: string) => page.getByRole("main").getByRole("region", { name });
const termRadio = (page: Page, label: string) =>
  page.getByRole("radiogroup", { name: "Academic term" }).getByRole("radio", { name: new RegExp(`^${label}`) });

/** The row a key heads, inside a group. */
const row = (scope: Locator, key: string) =>
  scope.locator("dl > div").filter({ has: scope.page().locator("dt", { hasText: new RegExp(`^${key}`) }) });

/** Console lines a scenario that answers with errors is expected to print. */
const unexpected = (errors: readonly string[]) => errors.filter((error) => !/status of 500/.test(error));

/**
 * One more chat reply, sent the way the chat page sends it. In the ai-limit scenario the spend is
 * $4.9999, so this reply crosses the $5.00 cap. Resolves to the reply's HTTP status.
 */
const SEND_ONE_MORE_REPLY = `(async () => {
  const headers = { Authorization: "Bearer demo-token", "Content-Type": "application/json" };
  const threads = await (await fetch("/api/chat/threads?thread_type=chat", { headers })).json();
  const open = threads.find((thread) => !thread.is_locked);
  const reply = await fetch("/api/chat/message", { method: "POST", headers, body: JSON.stringify({ message: "One more question", thread_id: open.id }) });
  return reply.status;
})()`;

test.beforeEach(async ({ context }) => {
  // Nothing leaves the machine: the Buy Me a Coffee widget (loaded when its link is pointed at or
  // focused) is refused, and its page is a stand-in.
  await context.route("https://cdnjs.buymeacoffee.com/**", (route) => route.abort());
  await context.route("https://buymeacoffee.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Buy me a coffee</title>" }));
});

test.describe("what Settings shows", () => {
  test("every group, in the design’s order, with the account, the terms and the AI usage; axe passes in both themes (ST-01, ST-03, ST-06, ST-09 to ST-11)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openDemo(SETTINGS);
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeAttached();
    await expect(page.locator("main section h2")).toHaveText(["Account", "Academic term", "AI usage", "Theme", "Support and contact", "Tour", "Session"]);

    const account = region(page, "Account");
    await expect(row(account, "Name")).toContainText("Demo Student");
    await expect(account.getByText("demo.student@uwaterloo.ca")).toHaveCount(1);

    await expect(termRadio(page, "Winter 2027")).toHaveAttribute("aria-checked", "true");
    await expect(termRadio(page, "Winter 2027")).toContainText("Default");
    await expect(termRadio(page, "Winter 2027")).toContainText("Currently viewing");
    await expect(termRadio(page, "Spring 2027")).toHaveAttribute("aria-checked", "false");

    const usage = region(page, "AI usage");
    await expect(row(usage, "AI budget")).toContainText("$0.00 of $5.00");
    await expect(row(usage, "AI budget")).toContainText("Less than a cent so far.");
    await expect(row(usage, "Chat threads")).toContainText("3 / 30");
    await expect(row(usage, "Schedule AI threads")).toContainText("1 / 30");
    await expect(row(usage, "Chat messages")).toContainText("7");
    await expect(row(usage, "Tokens")).toContainText("58,214 in · 3,902 out · 8 queries");
    await expect(usage).toContainText("15 messages per chat thread · 20 per Schedule AI conversation.");
    await expect(usage).not.toContainText("/ 150");

    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("prints the version the build carries, without a 'powered by' claim (ST-19)", async ({ page, openDemo }) => {
    await openDemo(SETTINGS);
    const support = region(page, "Support and contact");
    await expect(support).toContainText(/Not affiliated with the University of Waterloo\. Version \d+\.\d+\.\d+\./);
    await expect(support).not.toContainText(/powered by/i);
  });
});

test.describe("the term (ST-04, ST-05)", () => {
  test("switches the whole app to the chosen term, with a toast, using the term list loaded at start", async ({ page, openDemo, consoleErrors }) => {
    const termRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/terms")) termRequests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    });
    await openDemo(SETTINGS);
    await expect(termRadio(page, "Winter 2027")).toHaveAttribute("aria-checked", "true");

    // Pressing the term already viewed sends nothing; the request list below proves it.
    await termRadio(page, "Winter 2027").click();
    await page.keyboard.press("Space");
    await expect(termRadio(page, "Spring 2027")).not.toHaveAttribute("aria-disabled", "true");

    await termRadio(page, "Spring 2027").click();
    await expect(page.getByText(SWITCHED)).toBeVisible();
    await expect(page.getByText(/^Switched to Winter 2027/)).toHaveCount(0);
    await expect(termRadio(page, "Spring 2027")).toHaveAttribute("aria-checked", "true");
    await expect(termRadio(page, "Spring 2027")).toContainText("Currently viewing");
    expect(termRequests).toEqual(["GET /api/terms", "POST /api/terms/select"]);

    // The account keeps the choice: after a reload the app starts on Spring 2027.
    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    await expect(termRadio(page, "Spring 2027")).toHaveAttribute("aria-checked", "true");
    expect(consoleErrors).toEqual([]);
  });

  test.describe("when the server refuses", () => {
    test.use({ scenario: "errors" });

    test("stays on the old term and says so", async ({ page, openDemo, consoleErrors }) => {
      await openDemo(SETTINGS);
      await termRadio(page, "Spring 2027").click();
      await expect(page.getByText("Failed to update term. Something went wrong on our side. Please try again.")).toBeVisible();
      await expect(termRadio(page, "Winter 2027")).toHaveAttribute("aria-checked", "true");
      await expect(termRadio(page, "Spring 2027")).not.toHaveAttribute("aria-disabled", "true");
      expect(unexpected(consoleErrors)).toEqual([]);
    });
  });

  test.describe("with one term posted", () => {
    test.use({ scenario: "sparse" });

    test("lists it alone and says others appear when they are added", async ({ page, openDemo }) => {
      await openDemo(SETTINGS);
      await expect(page.getByRole("radiogroup", { name: "Academic term" }).getByRole("radio")).toHaveCount(1);
      await expect(region(page, "Academic term")).toContainText("Winter 2027 is the only term posted right now; others appear here when they are added.");
    });
  });
});

test.describe("AI usage states (ST-06 to ST-08, ST-12)", () => {
  test.describe("slow", () => {
    test.use({ scenario: "slow" });

    test("says it is loading the usage until it arrives", async ({ page, openDemo }) => {
      await openDemo(SETTINGS);
      const usage = region(page, "AI usage");
      await expect(usage.getByRole("status")).toHaveText("Loading usage data…", { timeout: 15_000 });
      await expect(row(usage, "Chat threads")).toContainText("3 / 30", { timeout: 15_000 });
    });
  });

  test.describe("failing", () => {
    test.use({ scenario: "errors" });

    test("says only that the usage is unavailable, offers Retry, and passes axe", async ({ page, openDemo, consoleErrors }) => {
      let usageRequests = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/api/chat/usage") usageRequests += 1;
      });
      await openDemo(SETTINGS);
      const usage = region(page, "AI usage");
      await expect(usage.getByRole("alert")).toContainText("Usage data unavailable.");
      await expect(usage).toContainText("Your budget still applies while this is down.");
      await expect(usage).not.toContainText(/backend|reachable|\$/i);
      // The app's own retries for a server error have run by now; Retry asks again on top of them.
      const askedBeforeRetry = usageRequests;
      await usage.getByRole("button", { name: "Retry" }).click();
      await expect.poll(() => usageRequests).toBeGreaterThan(askedBeforeRetry);
      await expect(usage.getByRole("alert")).toContainText("Usage data unavailable.");
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });
      expect(unexpected(consoleErrors)).toEqual([]);
    });
  });

  test.describe("near and at the limit", () => {
    test.use({ scenario: "ai-limit" });

    test("warns above 80% with what is left and Contact us, and passes axe", async ({ page, openDemo }) => {
      await openDemo(SETTINGS);
      const usage = region(page, "AI usage");
      await expect(row(usage, "AI budget")).toContainText("Nearly used up");
      await expect(row(usage, "About the budget")).toContainText("Less than a cent left of your $5.00.");
      await expect(usage.getByRole("link", { name: "Contact us" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com?subject=Usage%20Limit%20Increase");
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });
    });

    test("says the limit is reached, not approaching, once a reply crosses it", async ({ page, openDemo }) => {
      // Asked from the home page, which never loads the usage, so Settings reads it fresh.
      await openDemo("/");
      expect(await page.evaluate(SEND_ONE_MORE_REPLY)).toBe(200);

      await goInApp(page, SETTINGS);
      const usage = region(page, "AI usage");
      await expect(row(usage, "AI budget")).toContainText("Limit reached");
      await expect(row(usage, "About the budget")).toContainText("You’ve reached the AI usage limit.");
      await expect(usage).not.toContainText(/approaching|Nearly used up/i);
    });
  });
});

test.describe("the theme (ST-18)", () => {
  test("applies the written choice at once, keeps it after a reload, and System follows the device", async ({ page, openDemo }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await openDemo(SETTINGS);
    const theme = region(page, "Theme").getByRole("radiogroup", { name: "Theme" });
    await expect(theme.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");

    await theme.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(14, 14, 13)");
    await expect(region(page, "Theme")).toContainText("Always dark on this browser, whatever your device is set to.");
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(region(page, "Theme").getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

    await region(page, "Theme").getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: "System" }).click();
    await expect(page.locator("html")).toHaveClass(/\blight\b/);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(region(page, "Theme")).toContainText("System follows your device, which is set to dark right now.");
  });
});

test.describe("a browser that used the old app, and a rollback to it (G-17, CUTOVER.md)", () => {
  /** What the old app (8247b2d; the live 6073588 uses the same keys) left in a returning student’s browser. */
  const OLD_KEYS: Readonly<Record<string, string>> = {
    "coursematch-term": JSON.stringify({ state: { selectedTerm: "1275" }, version: 0 }),
    theme: "dark",
    "coursematch-tour-seen": "true",
    "cm-course-colors": JSON.stringify({ "CS 341": 3 }),
    "cm-schedule-ui:1271:412": JSON.stringify({ viewMode: "day", showLocation: false }),
    "cm-schedule-ui-last-active:1271": "412",
  };
  const oldKeys = (page: Page) =>
    page.evaluate<Record<string, string | null>>(`Object.fromEntries(${JSON.stringify(Object.keys(OLD_KEYS))}.map((key) => [key, localStorage.getItem(key)]))`);
  const oldTerm = (code: string) => JSON.stringify({ state: { selectedTerm: code }, version: 0 });

  test("carries the term and Dark over before the app runs, deletes none of the old keys, and writes term and theme changes back in the old shape", async ({
    page,
    openDemo,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    // Seeded on the first load only, so every later load sees what the app left behind.
    await page.addInitScript(
      `if (sessionStorage.getItem("seeded-old-keys") === null) { sessionStorage.setItem("seeded-old-keys", "1"); for (const [key, value] of Object.entries(${JSON.stringify(OLD_KEYS)})) localStorage.setItem(key, value); }`,
    );
    // The class the inline script put on <html> by the time the document was parsed, before any module ran.
    await page.addInitScript(`document.addEventListener("DOMContentLoaded", () => { window.__parsedThemeClass = document.documentElement.className; });`);

    await openDemo(SETTINGS);
    expect(await page.evaluate<string>("window.__parsedThemeClass")).toMatch(/\bdark\b/);
    await expect(termRadio(page, "Spring 2027")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await oldKeys(page)).toEqual(OLD_KEYS);

    // The Schedule page reads the colours and view settings, and leaves them where they are.
    await goInApp(page, "/app/schedule");
    await expect(page.getByRole("button", { name: /^Schedule: / })).toBeVisible({ timeout: 15_000 });
    expect(await oldKeys(page)).toEqual(OLD_KEYS);

    await goInApp(page, SETTINGS);
    await region(page, "Theme").getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveClass(/\blight\b/);
    await termRadio(page, "Winter 2027").click();
    await expect(termRadio(page, "Winter 2027")).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => oldKeys(page)).toEqual({ ...OLD_KEYS, theme: "light", "coursematch-term": oldTerm("1271") });
  });
});

test.describe("support and contact (ST-13, ST-14)", () => {
  test("opens Buy me a coffee in a new tab when the widget is not there, never doing nothing, and links the rest", async ({ page, openDemo }) => {
    await openDemo(SETTINGS);
    const support = region(page, "Support and contact");

    const [popup] = await Promise.all([page.waitForEvent("popup"), support.getByRole("link", { name: /^Buy me a coffee/ }).click()]);
    await expect(popup).toHaveURL("https://buymeacoffee.com/coursematch");

    await expect(support.getByRole("link", { name: "Send feedback" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com?subject=GoodbyeQuest%20feedback");
    for (const [name, href] of [
      ["GitHub", "https://github.com/Coder-Meet"],
      ["LinkedIn", "https://www.linkedin.com/in/mp518"],
    ] as const) {
      const link = support.getByRole("link", { name: new RegExp(`^${name}`) });
      await expect(link).toHaveAttribute("href", href);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });
});

test.describe("the tour and the session (ST-15 to ST-17)", () => {
  test("Replay tour hands over to the tour without an error", async ({ page, openDemo, consoleErrors }) => {
    await openDemo(SETTINGS);
    await region(page, "Tour").getByRole("button", { name: "Replay tour" }).click();
    expect(consoleErrors).toEqual([]);
  });

  test("Sign out ends the session and lands on the home page; /app then asks to sign in", async ({ page, openDemo }) => {
    await openDemo(SETTINGS);
    await region(page, "Session").getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await goInApp(page, SETTINGS);
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fapp%2Fsettings$/);
  });
});

test.describe("keyboard and phone (G-21, G-23)", () => {
  test("reaches every control in reading order with a visible focus ring", async ({ page, openDemo }) => {
    await openDemo(SETTINGS);
    // The usage section's mail link comes with the usage figures; tabbing before they arrive skips it.
    await expect(region(page, "AI usage").getByRole("link", { name: "meet@goodbyequest.com" })).toBeVisible();
    await termRadio(page, "Winter 2027").focus();
    const reached: string[] = [];
    for (let step = 0; step < 9; step += 1) {
      await page.keyboard.press("Tab");
      const focused = page.locator(":focus");
      await expect(focused).toHaveCSS("outline-style", "solid");
      reached.push((await focused.textContent())?.trim() ?? "");
    }
    expect(reached).toEqual([
      "meet@goodbyequest.com",
      "System",
      "Send feedback",
      "meet@goodbyequest.com",
      "Buy me a coffee (opens in a new tab)",
      "GitHub(opens in a new tab)",
      "LinkedIn(opens in a new tab)",
      "Replay tour",
      "Sign out",
    ]);
  });

  test("scrolls only the page, never the app around it, even past the end", async ({ page, openDemo }) => {
    await openDemo(SETTINGS);
    await expect(row(region(page, "AI usage"), "Chat threads")).toContainText("3 / 30");
    const documentOverflow = `document.documentElement.scrollHeight - window.innerHeight`;
    expect(await page.evaluate(documentOverflow)).toBe(0);

    await page.locator("#main-content").hover();
    await page.mouse.wheel(0, 5_000);
    await region(page, "Session").getByRole("button", { name: "Sign out" }).focus();
    await page.keyboard.press("End");
    await page.mouse.wheel(0, 5_000);
    await expect(region(page, "Session").getByRole("button", { name: "Sign out" })).toBeInViewport();
    expect(await page.evaluate(`[window.scrollY, ${documentOverflow}]`)).toEqual([0, 0]);
  });

  test("fits a 360px phone with no sideways scroll and 44px controls", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The phone project is 360px wide.");
    await openDemo(SETTINGS);
    await expect(row(region(page, "AI usage"), "Chat threads")).toContainText("3 / 30");
    const overflow = await page.evaluate(
      `[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById("main-content"))]`,
    );
    expect(overflow).toEqual([0, 0]);

    // Every control. Links inside a sentence (the address in the usage note) are left out: WCAG
    // exempts them from the target size.
    const heights: [string, number][] = [];
    for (const control of await page.locator("main section").locator("button, dd a").all()) {
      const box = await control.boundingBox();
      heights.push([(await control.textContent())?.trim() ?? "", box?.height ?? 0]);
    }
    expect(heights.length).toBeGreaterThan(10);
    for (const [name, height] of heights) expect(height, `${name} is ${height}px tall`).toBeGreaterThanOrEqual(44);
  });
});
