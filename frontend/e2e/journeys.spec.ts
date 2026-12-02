import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { goInApp } from "./support/app";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * Journeys across pages (map 6.4, WP-90), each in one page load of the demo build, on a desktop and
 * a 360px phone: signing in, finding a course, adding a section and seeing it on the calendar and in
 * the exported file; a chat proposal applied and the schedule changed; watching a section, turning
 * its alert on and off and removing it; switching term and every page following; and two accounts
 * on one browser, where the second sees nothing of the first (G-15). The pages' own specs hold each
 * step in detail; these hold the hand-offs between them.
 */

/** Winter 2027 has not started, so every page opens on its first week of classes. */
const TODAY = new Date("2026-11-24T12:00:00-05:00");

test.use({ timezoneId: "America/Toronto" });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(TODAY);
});

const main = (page: Page) => page.getByRole("main");
/** The rail on a desktop, the tab bar on a phone: CSS shows one of the two "Main" navigations. */
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const searchBox = (page: Page) => page.getByRole("searchbox", { name: "Search courses" });
const courseRow = (page: Page, code: string) => page.getByRole("article", { name: new RegExp(`^${code} `) });
const picker = (page: Page) => page.getByRole("button", { name: /^Schedule: / });
const schedulePanel = (page: Page) => page.getByRole("complementary", { name: / details$/ });
const chatBox = (page: Page) => page.getByRole("textbox", { name: "Message" });
const conversation = (page: Page) => page.getByRole("region", { name: "Conversation" });

/** Opens a page from the navigation, as a student would, without a reload (a reload starts the demo's data again). */
async function openFromNav(page: Page, label: "AI Chat" | "Schedule" | "Courses" | "Watchlist" | "Settings") {
  await nav(page).getByRole("link", { name: new RegExp(`^${label}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: label === "AI Chat" ? "AI Chat" : label })).toBeAttached();
}

/** Signs out from Settings' own Sign out (on every width) and lands on the landing page. */
async function signOut(page: Page) {
  await goInApp(page, "/app/settings");
  await main(page).getByRole("button", { name: /^Sign out$/ }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** Signs in on the sign-in page with the demo's email code. */
async function signIn(page: Page, email: string) {
  await goInApp(page, "/auth");
  await page.getByLabel("UW email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("6-digit code").fill("424242");
  await page.getByRole("button", { name: /^Verify & (sign in|create account)$/ }).click();
  await expect(page).toHaveURL(/\/app\/chat(\/\d+)?$/);
}

/** A new account meets the product tour first. */
async function skipTour(page: Page) {
  const tour = page.getByRole("dialog", { name: "Plan here, enrol on Quest" });
  await expect(tour).toBeVisible();
  await tour.getByRole("button", { name: "Skip tour" }).click();
  await expect(tour).toHaveCount(0);
}

/** On a phone the schedule opens on the day agenda; the week shows every block. */
async function showWeek(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("radio", { name: "Week" }).click();
  await expect(page.getByRole("radio", { name: "Week" })).toHaveAttribute("aria-checked", "true");
}

const block = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}, `) }).first();

test.describe("planning a course", () => {
  test("signs in, finds CS 135, adds its lecture to Plan A, sees it on the week and in the exported calendar file", async ({ page, openDemo, isMobile, consoleErrors }) => {
    await openDemo("/app/settings");
    await signOut(page);
    await signIn(page, "demo.student@uwaterloo.ca");
    await expect(page.getByText("Welcome back.")).toBeVisible();

    await openFromNav(page, "Courses");
    await searchBox(page).fill("CS 135");
    const cs135 = courseRow(page, "CS 135");
    await expect(cs135).toBeVisible();
    await cs135.getByRole("button", { name: "Add CS 135 LEC 001 to a schedule" }).click();
    const dialog = page.getByRole("dialog", { name: "Add CS 135 LEC 001 to which schedule?" });
    await expect(dialog.getByRole("radio", { name: /^Plan A/ })).toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("button", { name: "Add to Plan A" }).click();
    await expect(page.getByText(/^Added CS 135 LEC 001 to Plan A/)).toBeVisible();
    await expect(cs135.getByText("In Plan A", { exact: true })).toBeVisible();

    await openFromNav(page, "Schedule");
    await expect(picker(page)).toHaveText(/Plan A/);
    await showWeek(page, isMobile);
    await expect(block(page, "CS 135 LEC 001")).toBeVisible();

    if (isMobile) await page.getByRole("button", { name: "Export Plan A" }).first().scrollIntoViewIfNeeded();
    await schedulePanel(page).getByRole("button", { name: "Export Plan A" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /Calendar file/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Plan_A.ics");
    const ics = (await readFile(await file.path(), "utf8")).replace(/\r\n /g, "");
    // Tue Thu 11:30, from the first Tuesday of the term.
    expect(ics).toMatch(/DTSTART;TZID=America\/Toronto:20270112T113000\r\nDTEND;TZID=America\/Toronto:20270112T125000\r\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;[^\r]*\r\nSUMMARY:CS 135 LEC 001\r\n/);
    expect(consoleErrors).toEqual([]);
  });

  test("applies a chat proposal to Plan A, and the schedule shows the change", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/chat/9288");
    await expect(conversation(page).getByText(/^I need to take CS 341 next term/)).toBeVisible({ timeout: 15_000 });
    await chatBox(page).fill("Add CS 135 to my schedule");
    await chatBox(page).press("Enter");
    const card = conversation(page).getByRole("group", { name: "Proposed changes" });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText("CS 135");
    await card.getByRole("button", { name: /^Apply (P1|\d changes)$/ }).click();
    const applied = conversation(page).getByRole("group", { name: "Applied changes" });
    await expect(applied).toBeVisible();
    await expect(applied).toContainText(/Applied to Plan A/);
    // Axe reads a toast mid-fade as low contrast; the card is what is checked.
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });
    await expectNoAxeViolations(page, { colorScheme: "light" });

    await openFromNav(page, "Schedule");
    await expect(picker(page)).toHaveText(/Plan A/);
    await showWeek(page, isMobile);
    await expect(block(page, "CS 135 LEC 001")).toBeVisible();
  });
});

test.describe("watching a section", () => {
  test("watches a full section from Courses, turns its alert on and off on the watchlist, and stops watching it", async ({ page, openDemo }) => {
    await openDemo("/app/courses?q=CS+479");
    const cs479 = courseRow(page, "CS 479");
    const full = cs479.locator('[data-class-number="6073"]');
    await full.getByRole("button", { name: "Watch CS 479 LEC 001" }).click();
    await expect(full.getByRole("link", { name: /CS 479 LEC 001 is on your watchlist/ })).toBeVisible();

    await openFromNav(page, "Watchlist");
    const row = main(page).getByRole("row").filter({ has: page.getByRole("button", { name: "Stop watching CS 479 LEC 001" }) });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Notify me when a seat opens in CS 479 LEC 001" }).click();
    await expect(row).toContainText("Alert on");
    await row.getByRole("button", { name: /^Turn off/ }).click();
    await expect(row.getByRole("button", { name: "Notify me when a seat opens in CS 479 LEC 001" })).toBeVisible();

    await row.getByRole("button", { name: "Stop watching CS 479 LEC 001" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Stop watching CS 479 LEC 001?" });
    await confirm.getByRole("button", { name: "Stop watching" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(row).toHaveCount(0);

    // The course row says so too: Watch is back.
    await openFromNav(page, "Courses");
    await searchBox(page).fill("CS 479");
    await expect(courseRow(page, "CS 479").locator('[data-class-number="6073"]').getByRole("button", { name: "Watch CS 479 LEC 001" })).toBeVisible();
  });
});

test.describe("switching term", () => {
  test("moves every page to Spring 2027: courses, the schedule, the watchlist, the term in the shell and in Settings", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/settings");
    const term = (label: string) => page.getByRole("radiogroup", { name: "Academic term" }).getByRole("radio", { name: new RegExp(`^${label}`) });
    await term("Spring 2027").click();
    await expect(term("Spring 2027")).toHaveAttribute("aria-checked", "true");

    // The shell names the term: the rail's term block on a desktop, the phone header otherwise.
    const shellTerm = isMobile ? page.getByRole("banner").getByText("Spring 2027") : page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Term/ });
    await expect(shellTerm).toContainText("Spring 2027");

    await openFromNav(page, "Courses");
    await expect(main(page).locator("header")).toContainText("Spring 2027");

    await openFromNav(page, "Schedule");
    // A term with no schedule gets one named after it; Winter's are not offered here.
    await expect(picker(page)).toHaveText(/Spring 2027/, { timeout: 15_000 });
    await picker(page).click();
    await expect(page.getByRole("menuitemradio", { name: /Plan A|Backup/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await openFromNav(page, "Watchlist");
    await expect(main(page)).toContainText("Your watchlist is empty.");
    await expect(main(page)).toContainText("0 of 5 slots");
  });
});

test.describe("two accounts on one browser (G-15)", () => {
  test("signs out, signs in as another student who sees nothing of the first, then back again", async ({ page, openDemo }) => {
    await openDemo("/app/chat/9288");
    await expect(conversation(page).getByText(/^I need to take CS 341 next term/)).toBeVisible({ timeout: 15_000 });
    // Something only the first student has: an unsent draft, and a schedule of their own.
    await chatBox(page).fill("A draft only the demo student wrote");
    await goInApp(page, "/app/schedule");
    await picker(page).click();
    await page.getByRole("menuitem", { name: "New schedule" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("Demo student’s secret plan");
    await page.keyboard.press("Enter");
    await expect(picker(page)).toHaveText(/Demo student’s secret plan/);

    await signOut(page);
    await signIn(page, "second.student@uwaterloo.ca");
    await skipTour(page);
    // A new account: the welcome, no chats, and an empty box.
    await expect(main(page).getByText("Ask about courses, sections, professors or your week.")).toBeVisible();
    await expect(chatBox(page)).toHaveValue("");
    await expect(page.getByText(/CS 341 next term/)).toHaveCount(0);

    await openFromNav(page, "Schedule");
    await expect(picker(page)).toHaveText(/Winter 2027/, { timeout: 15_000 });
    await picker(page).click();
    await expect(page.getByRole("menuitemradio")).toHaveCount(1);
    await expect(page.getByRole("menuitemradio", { name: /Plan A|Backup|secret plan/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await openFromNav(page, "Watchlist");
    await expect(main(page)).toContainText("Your watchlist is empty.");
    await goInApp(page, "/app/settings");
    await expect(main(page)).toContainText("second.student@uwaterloo.ca");
    await expect(main(page)).not.toContainText("demo.student@uwaterloo.ca");

    // Back as the first student: their schedules are theirs again; the draft went with the sign-out.
    await signOut(page);
    await signIn(page, "demo.student@uwaterloo.ca");
    await openFromNav(page, "Schedule");
    await picker(page).click();
    await expect(page.getByRole("menuitemradio", { name: /^Demo student’s secret plan/ })).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: /^Plan A/ })).toBeVisible();
  });
});

/** Whether `locator` has the keyboard's focus. */
const isFocused = (locator: Locator) => locator.evaluate((element: { ownerDocument: { activeElement: unknown } }) => element.ownerDocument.activeElement === element);

/**
 * Presses Tab (or Shift+Tab, back towards the rail) until `target` has focus, as a keyboard user
 * would, and fails after `limit` presses.
 */
async function tabTo(page: Page, target: Locator, { limit = 80, back = false }: { limit?: number; back?: boolean } = {}) {
  for (let presses = 0; presses < limit; presses += 1) {
    if (await isFocused(target)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  await expect(target).toBeFocused();
}

test.describe("by keyboard alone (G-21)", () => {
  test.skip(({ isMobile }) => isMobile, "Keyboard walks run on the desktop; phones are walked by touch in the other journeys.");

  test("signs in, adds a section from Courses, finds it on the schedule, and turns a watch’s alert on, with no pointer", async ({ page, openDemo }) => {
    await openDemo("/app/settings");
    await signOut(page);
    await goInApp(page, "/auth");
    const email = page.getByLabel("UW email");
    await tabTo(page, email);
    await page.keyboard.type("demo.student@uwaterloo.ca");
    await page.keyboard.press("Enter");
    const code = page.getByLabel("6-digit code");
    await expect(code).toBeFocused();
    await page.keyboard.type("424242");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/chat\/\d+$/);

    // The rail's Courses link, then "/" to the search box.
    await tabTo(page, nav(page).getByRole("link", { name: /^Courses/ }));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Courses" })).toBeAttached();
    await page.keyboard.press("/");
    await expect(searchBox(page)).toBeFocused();
    await page.keyboard.type("CS 135");
    const add = courseRow(page, "CS 135").getByRole("button", { name: "Add CS 135 LEC 001 to a schedule" });
    await expect(add).toBeVisible();
    await tabTo(page, add);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Add CS 135 LEC 001 to which schedule?" });
    await expect(dialog).toBeVisible();
    // The arrow keys move between schedules; Backup, then back to Plan A.
    await expect(dialog.getByRole("radio", { name: /^Plan A/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(dialog.getByRole("radio", { name: /^Backup/ })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowUp");
    await tabTo(page, dialog.getByRole("button", { name: "Add to Plan A" }), { limit: 10 });
    await page.keyboard.press("Enter");
    await expect(page.getByText(/^Added CS 135 LEC 001 to Plan A/)).toBeVisible();
    // Focus stays in the row it came from: its Remove now.
    await expect(courseRow(page, "CS 135").getByRole("button", { name: "Remove CS 135 LEC 001 from Plan A" })).toBeFocused();

    await tabTo(page, nav(page).getByRole("link", { name: /^Schedule/ }), { back: true, limit: 200 });
    await page.keyboard.press("Enter");
    await expect(picker(page)).toHaveText(/Plan A/);
    await tabTo(page, block(page, "CS 135 LEC 001"), { limit: 120 });
    await expect(block(page, "CS 135 LEC 001")).toBeFocused();

    await tabTo(page, nav(page).getByRole("link", { name: /^Watchlist/ }), { back: true, limit: 200 });
    await page.keyboard.press("Enter");
    const bet = main(page).getByRole("row").filter({ has: page.getByRole("button", { name: "Stop watching BET 210 LEC 081" }) });
    await expect(bet).toBeVisible();
    const toggle = bet.getByRole("button", { name: /^(Notify me when a seat opens in BET 210 LEC 081|Turn off)/ }).first();
    const before = (await toggle.textContent()) ?? "";
    await tabTo(page, toggle);
    await page.keyboard.press("Enter");
    await expect(bet).not.toContainText(before.includes("Turn off") ? "Alert on" : "Notify me");
  });
});
