import type { Page } from "@playwright/test";
import { goInApp } from "./support/app";
import { expectNoAxeViolations } from "./support/axe";
import { overflowProblems } from "./support/fit";
import { expect, test } from "./support/fixtures";

/**
 * The watchlist (map 2.14, WL-01 to WL-23) in the demo build: the grouped list with its seats, age
 * and alerts, turning alerts on and off, stopping watching with a confirmation, the loading, empty,
 * failed and full states, the unsubscribe link through sign-in, another term, the keyboard, a 360px
 * phone and axe in both themes. The demo student watches four Winter 2027 sections
 * (`src/demo/fixtures/authed/watchlist.json`).
 */

const WATCHLIST = "/app/watchlist";
const BET = "BET 210 LEC 081";
const MATH = "MATH 135 LEC 081";
const CS341 = "CS 341 LEC 001";
const CS479 = "CS 479 LEC 003";

const main = (page: Page) => page.getByRole("main");
const table = (page: Page) => main(page).getByRole("table", { name: "Watched sections, Winter 2027" });
/** A watched section's row: the one holding its remove button. */
const rowOf = (page: Page, name: string) => table(page).getByRole("row").filter({ has: page.getByRole("button", { name: `Stop watching ${name}` }) });
const slots = (page: Page) => main(page).getByText(/^[–\d] of 5 slots$/);

/** The requests the page sends to the watchlist routes, as "POST /api/watchlist/233/notify". */
function recordWatchlistRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/watchlist")) requests.push(`${request.method()} ${url.pathname}`);
  });
  return requests;
}

/** Console lines a scenario that answers with errors is expected to print. */
const unexpected = (errors: readonly string[]) => errors.filter((error) => !/status of 500/.test(error));

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    `[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById("main-content"))]`,
  );
  expect(overflow).toEqual([0, 0]);
}

/**
 * Every visible button matched by `selector` can be hit across at least 44px (G-23): its box, or
 * for a quiet button (an underlined word) the invisible area its `::after` adds on phones. The
 * course code and title are links in a row's text, which the rule does not cover (axe's
 * target-size check runs on them). Page code is a string, as in the other specs: the e2e project
 * has no DOM types.
 */
async function expectTouchTargets(page: Page, selector: string) {
  const heights: [string, number][] = await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
    .filter((element) => element.getClientRects().length > 0)
    .map((element) => {
      const own = element.getBoundingClientRect().height;
      const extension = getComputedStyle(element, "::after");
      const height = extension.content === "none" ? own : Math.max(own, parseFloat(extension.height) || 0);
      return [element.getAttribute("aria-label") ?? element.textContent.trim(), height];
    })`);
  expect(heights.length).toBeGreaterThan(5);
  for (const [name, height] of heights) expect(height, `${name} is ${height}px tall`).toBeGreaterThanOrEqual(44);
}

test.describe("what the watchlist shows", () => {
  test("the term’s sections grouped by status, with seats, their age and every alert; axe passes in both themes (WL-01 to WL-05, WL-08 to WL-13, WL-20, WL-23)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openDemo(WATCHLIST);
    await expect(table(page)).toBeVisible();
    await expect(slots(page)).toHaveText("4 of 5 slots");
    await expect(main(page).getByText(/^Up to 5 sections per term\./)).toBeVisible();
    await expect(main(page).getByRole("link", { name: "Change term" })).toHaveAttribute("href", "/app/settings#term");
    await expect(main(page).getByText(/^Seats updated \d\d:\d\d$/)).toBeVisible();
    await expect(rowOf(page, CS479)).toContainText(/Full\s*at \d\d:\d\d/);

    const heads = table(page).getByRole("row").filter({ hasNot: page.getByRole("button") });
    await expect(heads.filter({ hasText: /^(Full|Nearly full|Open)\d$/ })).toHaveText(["Full2", "Nearly full1", "Open1"]);

    await expect(rowOf(page, BET)).toContainText("Business Technology and Infrastructure");
    await expect(rowOf(page, BET)).toContainText("Online · Instructor TBA");
    await expect(rowOf(page, BET)).toContainText(/Alert on\s*·\s*Turn off/);
    await expect(rowOf(page, CS479)).toContainText("Mon Wed 16:00–17:20 · Room, instructor TBA");
    await expect(rowOf(page, CS479)).toContainText(/Emailed 12 Nov\s*·\s*Turn on again/);
    await expect(rowOf(page, CS341)).toContainText("Alerts are for full sections");
    await expect(rowOf(page, MATH)).toContainText("Open now: the email goes out on the next check, within about a minute.");
    await expect(rowOf(page, MATH)).toContainText(/\d+ open/);

    const course = rowOf(page, BET).getByRole("link", { name: "Business Technology and Infrastructure" });
    await expect(course).toHaveAttribute("href", "/app/courses/BET%20210");
    await expect(course).not.toHaveAttribute("target");

    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("sets the meeting time at 12px inside the row’s 12px line, and an iPhone 14 keeps the line whole (watchlist.html, DESIGN-SPEC .line12)", async ({
    page,
    openDemo,
  }, testInfo) => {
    await openDemo(WATCHLIST);
    const line = rowOf(page, CS479).getByText(/Room, instructor TBA/);
    const time = rowOf(page, CS479).getByText("16:00–17:20", { exact: true });
    await expect(line).toHaveCSS("font-size", "12px");
    await expect(time).toHaveCSS("font-size", "12px");
    await expect(time).toHaveCSS("line-height", "16px");
    if (testInfo.project.name !== "phone") return;

    // shots/watchlist-mobile.png: "Mon Wed 16:00–17:20 · Room, instructor TBA" on one line at 390px.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(line).toHaveText("Mon Wed 16:00–17:20 · Room, instructor TBA");
    await expect.poll(async () => (await line.boundingBox())?.height).toBeLessThanOrEqual(16.5);
  });

  test("gives each row’s title and meeting line the room at 1280px, the commonest laptop width, keeping every alert control inside its column (release rehearsal, 2026-11-27)", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "A laptop check.");
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDemo(WATCHLIST);
    await expect(table(page)).toBeVisible();
    for (const name of [BET, MATH, CS341, CS479]) {
      const row = rowOf(page, name);
      // Nothing in the title cell is cut: the course title and "Mon Wed 16:00–17:20 · Room, instructor TBA" in full.
      expect(await row.getByRole("cell").nth(1).evaluate(overflowProblems, { checkScroll: false }), `${name}: the title and meeting`).toEqual([]);
      // The alert control stays inside its column, wrapping its two parts if it must.
      expect(await row.getByRole("cell").nth(4).evaluate(overflowProblems, { checkScroll: false }), `${name}: the alert`).toEqual([]);
    }
    await expect(rowOf(page, CS479).getByText("Mon Wed 16:00–17:20 · Room, instructor TBA")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test("opens the course page in the same tab (WL-16)", async ({ page, openDemo }) => {
    await openDemo(WATCHLIST);
    await rowOf(page, CS341).getByRole("link", { name: "Algorithms" }).click();
    await expect(page).toHaveURL(/\/app\/courses\/CS%20341$/);
    expect(page.context().pages()).toHaveLength(1);
  });
});

test.describe("alerts (WL-12 to WL-15)", () => {
  test("turns an alert on and off again, one request per click, and the row says each state", async ({ page, openDemo, consoleErrors }) => {
    const requests = recordWatchlistRequests(page);
    await openDemo(WATCHLIST);
    const row = rowOf(page, CS479);
    await row.getByRole("button", { name: `Turn on again: the alert for ${CS479}` }).dblclick();
    await expect(row).toContainText(/Alert on\s*·\s*Turn off/);
    await expect(page.getByText(/We’ll email you once when a seat opens\./)).toBeVisible();

    // Turning the alert on cleared the email's date, as the server does, so off is plain off.
    await row.getByRole("button", { name: `Turn off the alert for ${CS479}` }).click();
    await expect(row.getByRole("button", { name: `Notify me when a seat opens in ${CS479}` })).toBeVisible();
    await expect(page.getByText(/No email will come for it\./)).toBeVisible();
    expect(requests.filter((request) => request.startsWith("POST"))).toEqual(["POST /api/watchlist/219/notify", "POST /api/watchlist/219/notify"]);
    expect(consoleErrors).toEqual([]);
  });
});

test.describe("stopping watching (WL-17 to WL-19)", () => {
  test("asks first, then removes with one request; the row and the slot count follow", async ({ page, openDemo, consoleErrors }) => {
    const requests = recordWatchlistRequests(page);
    await openDemo(WATCHLIST);
    await rowOf(page, MATH).getByRole("button", { name: `Stop watching ${MATH}` }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Its alert is on. Removing the section turns the alert off too, so no email will come for it.");
    await expect(dialog.getByRole("button", { name: "Keep watching" })).toBeFocused();
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Keep watching" }).click();
    await expect(dialog).toBeHidden();
    await expect(rowOf(page, MATH)).toBeVisible();

    await rowOf(page, MATH).getByRole("button", { name: `Stop watching ${MATH}` }).click();
    await dialog.getByRole("button", { name: "Stop watching" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/from your watchlist\.$/)).toBeVisible();
    await expect(rowOf(page, MATH)).toHaveCount(0);
    await expect(slots(page)).toHaveText("3 of 5 slots");
    expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual(["DELETE /api/watchlist/231"]);
    expect(consoleErrors).toEqual([]);
  });
});

test.describe("the list’s other states (WL-03, WL-06, WL-07)", () => {
  test.describe("failing", () => {
    test.use({ scenario: "errors" });

    test("says the list did not load, in place and never as empty, with Retry; axe passes", async ({ page, openDemo, consoleErrors }) => {
      await openDemo(WATCHLIST);
      const alert = main(page).getByRole("alert");
      await expect(alert).toContainText("Couldn’t load your watchlist.", { timeout: 15_000 });
      await expect(alert).toContainText("Your alerts are still on");
      await expect(alert.getByRole("button", { name: "Retry" })).toBeVisible();
      await expect(slots(page)).toHaveText("– of 5 slots");
      await expect(main(page).getByText(/watchlist is empty/i)).toHaveCount(0);
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });
      expect(unexpected(consoleErrors)).toEqual([]);
    });
  });

  test.describe("empty", () => {
    test.use({ scenario: "empty" });

    test("says it is empty, how sections get here, and leads to the courses; axe passes", async ({ page, openDemo, consoleErrors }) => {
      await openDemo(WATCHLIST);
      await expect(main(page).getByText("Your watchlist is empty.")).toBeVisible();
      await expect(slots(page)).toHaveText("0 of 5 slots");
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });
      await main(page).getByRole("link", { name: "Browse courses" }).click();
      await expect(page).toHaveURL(/\/app\/courses$/);
      expect(consoleErrors).toEqual([]);
    });
  });

  test.describe("slow", () => {
    test.use({ scenario: "slow" });

    test("says it is loading, with no count yet, then checks the seats", async ({ page, openDemo }) => {
      await openDemo(WATCHLIST);
      await expect(main(page).getByText("Loading your watchlist…")).toBeVisible();
      await expect(slots(page)).toHaveText("– of 5 slots");
      await expect(table(page)).toBeVisible({ timeout: 15_000 });
      await expect(main(page).getByText("Checking seats…")).toBeVisible();
      await expect(main(page).getByText(/^Seats updated \d\d:\d\d$/)).toBeVisible({ timeout: 15_000 });
    });

    // Every request takes 2 to 5 seconds here, so the second click lands while the DELETE is on its way.
    test("sends one DELETE however often Stop watching is clicked while it is on its way (WL-19)", async ({ page, openDemo }) => {
      const requests = recordWatchlistRequests(page);
      await openDemo(WATCHLIST);
      await rowOf(page, MATH).getByRole("button", { name: `Stop watching ${MATH}` }).click({ timeout: 15_000 });
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: "Stop watching" }).dblclick();
      await expect(dialog.getByRole("button", { name: "Stopping…" })).toBeDisabled();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
      await expect(rowOf(page, MATH)).toHaveCount(0);
      expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual(["DELETE /api/watchlist/231"]);
    });
  });

  test("at 5 of 5 says no slot is left", async ({ page, openDemo }) => {
    await openDemo(WATCHLIST);
    await expect(table(page)).toBeVisible();
    const status = await page.evaluate(`(async () => {
      const headers = { Authorization: "Bearer demo-token", "Content-Type": "application/json" };
      const added = await fetch("/api/watchlist", { method: "POST", headers, body: JSON.stringify({ section_id: 6073, course_id: "CS 479", term_code: "1271" }) });
      return added.status;
    })()`);
    expect(status).toBe(200);
    await main(page).getByRole("button", { name: "Refresh seats" }).click();
    await expect(slots(page)).toHaveText("5 of 5 slots");
    await expect(main(page).getByText(/To watch another Winter 2027 section, stop watching one of these first\./)).toBeVisible();
    await expect(rowOf(page, "CS 479 LEC 001").getByRole("button", { name: "Notify me when a seat opens in CS 479 LEC 001" })).toBeVisible();
  });
});

test.describe("the alert email’s unsubscribe link (WL-21)", () => {
  test("still offers to turn the alerts off after signing in, and does", async ({ page, openDemo, consoleErrors }) => {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDemo("/app/settings");
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^sign out$/i }).click();
    await expect(page).toHaveURL(/\/$/);
    if (viewport !== null) await page.setViewportSize(viewport);

    await goInApp(page, `${WATCHLIST}?unsubscribe=true`);
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fapp%2Fwatchlist%3Funsubscribe%3Dtrue$/);
    await page.getByLabel("UW email").fill("demo.student@uwaterloo.ca");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText(/^We sent a 6-digit code to/)).toBeVisible();
    await page.getByLabel("6-digit code").fill("424242");
    await page.getByLabel("6-digit code").press("Enter");
    await expect(page).toHaveURL(/\/app\/watchlist\?unsubscribe=true$/);

    const prompt = main(page).getByRole("region", { name: "Turn off your watchlist alerts?" });
    await expect(prompt).toContainText(`Two alerts are on in Winter 2027: ${BET} and ${MATH}.`);
    // Axe runs on the prompt in the tests below, without the sign-in toast fading in over it.
    await prompt.getByRole("button", { name: "Turn off 2 alerts" }).click();
    await expect(page.getByText("Turned off 2 alerts. No more alert emails will come for them.")).toBeVisible();
    await expect(prompt).toBeHidden();
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    await expect(rowOf(page, BET)).toContainText("Notify me");
    expect(consoleErrors).toEqual([]);
  });
});

test.describe("another term (WL-22)", () => {
  test("shows only the new term’s sections once it is switched", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "The term menu is in the rail, which phones do not show.");
    await openDemo(WATCHLIST);
    await expect(table(page)).toBeVisible();
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /Winter 2027/ }).click();
    await page.getByRole("menuitemradio", { name: /Spring 2027/ }).click();
    await expect(main(page).getByText("Your watchlist is empty.")).toBeVisible();
    await expect(main(page).getByText(/^Showing Spring 2027\./)).toBeVisible();
    await expect(main(page).getByRole("table")).toHaveCount(0);
  });
});

test.describe("keyboard and phone (G-21, G-23)", () => {
  test("reaches a row’s links and controls in reading order with a visible focus ring", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "Keyboards are tested at desktop width.");
    await openDemo(WATCHLIST);
    await rowOf(page, BET).getByRole("link", { name: "BET 210" }).focus();
    const reached: string[] = [];
    for (let step = 0; step < 5; step += 1) {
      const focused = page.locator(":focus");
      await expect(focused).toHaveCSS("outline-style", "solid");
      reached.push((await focused.getAttribute("aria-label")) ?? (await focused.textContent())?.trim() ?? "");
      await page.keyboard.press("Tab");
    }
    expect(reached).toEqual(["BET 210", "Business Technology and Infrastructure", `Turn off the alert for ${BET}`, `Stop watching ${BET}`, "CS 479"]);

    // Enter on a row's control works, and the keyboard stays in the cell when it changes.
    await rowOf(page, BET).getByRole("button", { name: `Turn off the alert for ${BET}` }).focus();
    await page.keyboard.press("Enter");
    await expect(rowOf(page, BET).getByRole("button", { name: `Notify me when a seat opens in ${BET}` })).toBeFocused();
  });

  test("fits a 360px phone with no sideways scroll and 44px controls, with the unsubscribe prompt; axe passes in both themes", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The phone project is 360px wide.");
    await openDemo(`${WATCHLIST}?unsubscribe=true`);
    await expect(table(page)).toBeVisible();
    await expect(main(page).getByRole("region", { name: "Turn off your watchlist alerts?" })).toContainText("Two alerts are on");
    await expectNoSidewaysScroll(page);
    await expectTouchTargets(page, '#main-content [role="table"] button, #main-content section[aria-labelledby] > div button');
    await expect(main(page).getByRole("button", { name: "Refresh seats" })).toHaveCSS("height", "44px");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await rowOf(page, BET).getByRole("button", { name: `Stop watching ${BET}` }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});
