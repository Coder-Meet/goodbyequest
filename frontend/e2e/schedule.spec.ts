import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";
import { createSchedule, schedulePicker } from "./support/app";
import { FIT_WIDTHS, type FitOptions, LONG_MESSAGES, LONG_NAMES, type MeasuredElement, isTruncated, overflowProblems } from "./support/fit";

/**
 * The Schedule page (map 2.10 and 2.11, SC-01 to SC-59, AI-01 to AI-20) in the demo build: every
 * checklist line in the browser, the error and empty states, the keyboard, a 360px phone, and axe in
 * both themes. Unit and component tests hold the rules case by case.
 */

const PLAN_A = "/app/schedule?schedule=412";
const BACKUP = "/app/schedule?schedule=418";
/** Before Winter 2027 starts: the page opens on its first week of classes. */
const TODAY = new Date("2026-11-24T12:00:00-05:00");

const onDesktop = (isMobile: boolean) => test.skip(isMobile, "A wide-screen check: the phone project has its own.");
const onPhone = (isMobile: boolean) => test.skip(!isMobile, "A phone check: the phone project is 360px wide.");

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(TODAY);
});

const panel = (page: Page) => page.getByRole("complementary", { name: / details$/ });
const week = (page: Page) => page.getByRole("group", { name: /, (week of|Mon|Tue|Wed|Thu|Fri)/ });
const picker = schedulePicker;
const composer = (page: Page, name = "Plan A") => page.getByRole("textbox", { name: `Ask Schedule AI about ${name}` });
/** A console line a scenario that answers with errors is expected to print. */
const unexpected = (errors: readonly string[]) => errors.filter((error) => !/status of (500|429)/.test(error));

async function openPlanA(page: Page, openDemo: (path: string) => Promise<void>) {
  await openDemo(PLAN_A);
  await expect(picker(page)).toHaveText(/Plan A/);
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate<number[]>(
    `[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById("main-content"))]`,
  );
  expect(overflow).toEqual([0, 0]);
}

/** Axe reads a toast mid-fade as low contrast; toasts go after 4 seconds, and the page is what is checked. */
async function toastsGone(page: Page) {
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });
}

/**
 * Axe in each scheme, once the theme switch's colour transitions have finished: a control caught
 * halfway between two colours is not what a student reads. Looping animations (the stepper) are left
 * running.
 */
async function axe(page: Page, ...schemes: ("light" | "dark")[]) {
  for (const colorScheme of schemes) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${colorScheme}\\b`));
    await page.waitForFunction(`document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity)`);
    await expectNoAxeViolations(page, { colorScheme });
  }
}

async function heightOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  return box?.height ?? 0;
}

/** Where a dialog's buttons sit: the top of each, and the free space between the footer's edge and the first. */
function buttonLayout(panel: MeasuredElement): { tops: number[]; freeAtStart: number } {
  const buttons = Array.from(panel.querySelectorAll("button"));
  const footerLeft = buttons[0]?.parentElement?.getBoundingClientRect().left ?? 0;
  return {
    tops: buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
    freeAtStart: Math.round((buttons[0]?.getBoundingClientRect().left ?? 0) - footerLeft),
  };
}

/** The page's `getComputedStyle`, as far as `placeholderEnding` reads it: the e2e project has no DOM types. */
declare function getComputedStyle(element: unknown, pseudoElement?: string): { textOverflow: string; whiteSpace: string; overflow: string };

/**
 * How an empty text box ends a hint too long for it: the box's own text-overflow (which Chrome draws
 * the placeholder's ellipsis from) and the placeholder's. Runs in the page.
 */
function placeholderEnding(box: unknown) {
  const hint = getComputedStyle(box, "::placeholder");
  return { box: getComputedStyle(box).textOverflow, hint: { textOverflow: hint.textOverflow, whiteSpace: hint.whiteSpace, overflow: hint.overflow } };
}

/**
 * Every printed line of every block on the grid that is squeezed below its own line height or
 * reaches outside its block, as "<block>: <line>". Runs in the page (as a string: the e2e project
 * has no DOM types).
 */
const CUT_LINES = `[...document.querySelectorAll(".sc-blk")].flatMap((block) => {
  const box = block.getBoundingClientRect();
  const name = block.querySelector(".sr-only")?.textContent?.split(",").slice(0, 2).join(",");
  return [...block.children]
    .filter((line) => !line.matches(".sr-only, .sc-pop") && line.getClientRects().length > 0)
    .filter((line) => {
      const r = line.getBoundingClientRect();
      const height = parseFloat(getComputedStyle(line).lineHeight);
      const perLine = r.height / Math.max(1, Math.round(r.height / height));
      return perLine < height - 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5;
    })
    .map((line) => name + ": " + line.textContent);
})`;

/** Opens the conversation from the panel, which every width has (AI-01). */
async function openAi(page: Page) {
  await panel(page).getByRole("button", { name: "Ask Schedule AI" }).click();
}

async function ask(page: Page, text: string, name = "Plan A") {
  await composer(page, name).fill(text);
  await page.keyboard.press("Enter");
}

/**
 * At 1280px on the desktop project, and at 390 and 360px on the phone one: nothing scrolls sideways
 * (the page, the shell's <main>, the panel), nothing in the panel's Schedule AI part reaches past its
 * edges (its back link may end in an ellipsis), and nothing in `part` is cut off. The panel's width
 * grip straddles its border by design, so the part is measured rather than the panel.
 */
async function aiPartFits(page: Page, isMobile: boolean, part?: Locator, partOptions: FitOptions = {}) {
  for (const width of isMobile ? [390, 360] : [1280]) {
    const at = `at ${width}px`;
    await page.setViewportSize({ width, height: 800 });
    await noSidewaysScroll(page);
    expect(await panel(page).evaluate((element: MeasuredElement) => element.scrollWidth - element.clientWidth), `the panel scrolls sideways ${at}`).toBe(0);
    expect(await panel(page).locator("#sc-ai").evaluate(overflowProblems, { allowTruncation: true }), at).toEqual([]);
    if (part !== undefined) expect(await part.evaluate(overflowProblems, partOptions), at).toEqual([]);
  }
}

test.describe("schedules", () => {
  test("keeps the ruled week in place with a loading line until the schedules come (SC-01)", async ({ page, openDemo }) => {
    await openDemo(PLAN_A, { scenario: "slow" });
    await expect(page.getByRole("status").filter({ hasText: "Loading your schedules…" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Your schedule, loading" })).toHaveAttribute("aria-busy", "true");
    await expect(picker(page)).toHaveText(/Plan A/, { timeout: 20_000 });
  });

  test("gives a new student exactly one schedule, named after the term, with the empty week and its one action (SC-02, SC-03, SC-46)", async ({ page, openDemo, consoleErrors, isMobile }) => {
    await openDemo("/app/schedule", { scenario: "empty" });
    await expect(picker(page)).toHaveText(/Winter 2027/);
    await expect(page.getByText("No courses yet.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/app/courses");
    // No section of the student's own dates the term, so a sample of the term's sections does (lead ruling 13i).
    await expect(page.getByRole("heading", { level: 2, name: "Jan 11 – 15, 2027" })).toBeVisible();
    // The week line is a desktop bar's; a phone's bar has no room for it.
    if (!isMobile) await expect(page.getByText(/^Week 1 · classes run Jan 11 to /)).toBeVisible();
    await expect(page.getByRole("group", { name: "Legend" })).toHaveCount(0);
    await picker(page).click();
    await expect(page.getByRole("menuitemradio")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await axe(page, "light", "dark");
    expect(consoleErrors).toEqual([]);
  });

  test("opens the address’s schedule, else the one last open in the term (SC-04)", async ({ page, openDemo }) => {
    await openDemo(BACKUP);
    await expect(picker(page)).toHaveText(/Backup \(mostly online\)/);
    await openDemo("/app/schedule");
    await expect(picker(page)).toHaveText(/Backup \(mostly online\)/);
    await openDemo("/app/schedule?schedule=999999");
    await expect(picker(page)).toHaveText(/Backup \(mostly online\)/);
    await openDemo(PLAN_A);
    await expect(picker(page)).toHaveText(/Plan A/);
  });

  test("keeps the week in place with what failed and Retry when the schedules do not load (SC-05)", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/schedule", { scenario: "errors" });
    const alert = page.getByRole("alert").filter({ hasText: "Your schedules didn’t load." });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByText("No schedule")).toBeVisible();
    await axe(page, "light");
    expect(unexpected(consoleErrors)).toEqual([]);
  });

  test("lists the term’s schedules as whole rows under the term’s name, switches with one click, brings back each one’s view, and closes on Escape and outside (SC-06 to SC-08)", async ({ page, openDemo, isMobile }) => {
    await openPlanA(page, openDemo);
    await page.getByRole("radio", { name: "Month" }).click();
    await picker(page).click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("Winter 2027");
    await expect(menu.getByRole("menuitemradio", { name: /^Plan A/ })).toHaveAttribute("aria-checked", "true");
    // The row's second line, not its name, is what is clicked: the whole row selects.
    await menu.getByRole("menuitemradio", { name: /^Backup/ }).getByText(/sections/).click();
    await expect(menu).toHaveCount(0);
    await expect(picker(page)).toHaveText(/Backup/);
    // Backup has no settings of its own yet: the default view, the day agenda on a phone.
    await expect(page.getByRole("radio", { name: isMobile ? "Day" : "Week" })).toHaveAttribute("aria-checked", "true");
    await picker(page).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await picker(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    // Radix listens for a click outside from a timer it sets when the menu opens; one of ours queued after it runs later.
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 0))");
    await page.mouse.click(700, 500);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await picker(page).click();
    await page.getByRole("menuitemradio", { name: /^Plan A/ }).click();
    await expect(page.getByRole("radio", { name: "Month" })).toHaveAttribute("aria-checked", "true");
  });

  test("says what it made in a toast as wide as its sentence, centred at the top (spec e, Toast; G-18)", async ({ page, openDemo }) => {
    await openPlanA(page, openDemo);
    await createSchedule(page, "Plan Z");
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Created Plan Z." });
    await expect(toast).toBeVisible();
    // Sonner moves a toast in from above; it has arrived once it sits 16px from the top.
    await expect.poll(async () => Math.round((await toast.boundingBox())?.y ?? -1)).toBe(16);
    const box = await toast.boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    if (box === null) throw new Error("The toast has no box");
    // About 150px for this sentence: never the 480px of the stack, nor the phone's whole width.
    expect(box.width).toBeLessThan(200);
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1);
  });

  test("creates, renames and deletes a schedule through visible menu rows and dialogs, asking before the delete (SC-09, SC-11 to SC-14)", async ({ page, openDemo }) => {
    await openPlanA(page, openDemo);
    await picker(page).click();
    await page.getByRole("menuitem", { name: "New schedule" }).click();
    await expect(page.getByRole("textbox", { name: "Name" })).toHaveAttribute("placeholder", "Schedule 3");
    await page.getByRole("textbox", { name: "Name" }).fill("Plan C");
    await page.keyboard.press("Enter");
    await expect(picker(page)).toHaveText(/Plan C/);
    await expect(page.getByText("Created Plan C.")).toBeVisible();
    await expect(page.getByText("No courses yet.")).toBeVisible();
    await picker(page).click();
    await page.getByRole("menuitem", { name: "Rename Plan C" }).click();
    await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Plan C");
    await page.getByRole("textbox", { name: "Name" }).fill("Plan D");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(picker(page)).toHaveText(/Plan D/);
    await expect(page.getByText("Renamed to Plan D.")).toBeVisible();
    await picker(page).click();
    await page.getByRole("menuitem", { name: "Delete Plan D" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete Plan D?" });
    await expect(confirm).toContainText("This can’t be undone.");
    await toastsGone(page);
    await axe(page, "light");
    await confirm.getByRole("button", { name: "Keep Plan D" }).click();
    await expect(picker(page)).toHaveText(/Plan D/);
    await picker(page).click();
    await page.getByRole("menuitem", { name: "Delete Plan D" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete Plan D" }).click();
    await expect(page.getByText("Deleted Plan D.")).toBeVisible();
    await expect(picker(page)).not.toHaveText(/Plan D/);
    await picker(page).click();
    await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  });

  // One test per name and width, each with the slow budget (90 s): the three widths in one test took
  // 9–10 s alone and once reached the 30 s limit on a loaded machine.
  for (const [kind, name] of Object.entries(LONG_NAMES)) {
    for (const width of FIT_WIDTHS) {
      test(`keeps every word of the ${kind} ${name.length}-character name inside the page head, the picker, the rename and the delete dialogs at ${width}px (SC-11, ruling B)`, async ({ page, openDemo, isMobile }) => {
        onDesktop(isMobile);
        test.slow();
        await openPlanA(page, openDemo);
        await createSchedule(page, name);
        const at = `at ${width}px`;
        await page.setViewportSize({ width, height: 800 });
        // The head: the picker may end in an ellipsis, with the whole name in its name and tooltip;
        // the page never scrolls sideways.
        await noSidewaysScroll(page);
        await expect(picker(page)).toHaveAttribute("title", name);
        expect(await page.locator("#main-content header").first().evaluate(overflowProblems, { allowTruncation: true }), at).toEqual([]);

        // The menu prints the whole name, wrapping it.
        await picker(page).click();
        const menu = page.getByRole("menu");
        await expect(menu.getByRole("menuitemradio").filter({ hasText: name })).toBeVisible();
        expect(await menu.evaluate(overflowProblems), at).toEqual([]);

        // Rename: the name in its box, the title and the actions all inside the dialog.
        await page.getByRole("menuitem", { name: `Rename ${name}` }).click();
        const rename = page.getByRole("dialog", { name: `Rename ${name}` });
        await expect(rename.getByRole("textbox", { name: "Name" })).toHaveValue(name);
        expect(await rename.evaluate(overflowProblems), at).toEqual([]);
        await rename.getByRole("button", { name: "Cancel" }).click();
        await expect(rename).toHaveCount(0);

        // Delete: the question, the sentence and both buttons, whose labels repeat the name.
        await picker(page).click();
        await page.getByRole("menuitem", { name: `Delete ${name}` }).click();
        const confirm = page.getByRole("alertdialog", { name: `Delete ${name}?` });
        await expect(confirm).toContainText("Your watchlist and your chats are not touched");
        expect(await confirm.evaluate(overflowProblems), at).toEqual([]);
        await confirm.getByRole("button", { name: `Keep ${name}` }).click();
        await expect(confirm).toHaveCount(0);
      });
    }
  }

  test("ends a long name in the phone’s page head with an ellipsis, never pushing the page sideways (ruling B)", async ({ page, openDemo, isMobile }) => {
    onPhone(isMobile);
    await openPlanA(page, openDemo);
    await createSchedule(page, LONG_NAMES.unbroken);
    await noSidewaysScroll(page);
    expect(await picker(page).locator("span:not(.sr-only)").first().evaluate(isTruncated)).toBe(true);
    await expect(picker(page)).toHaveAttribute("title", LONG_NAMES.unbroken);
  });

  test("keeps short labels on one line at their own width, right-aligned, on a phone too (decision 10)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.setViewportSize({ width: 360, height: 800 });
    await picker(page).click();
    await page.getByRole("menuitem", { name: "Delete Plan A" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete Plan A?" });
    await expect(confirm).toBeVisible();
    expect(await confirm.evaluate(overflowProblems)).toEqual([]);
    const { tops, freeAtStart } = await confirm.evaluate(buttonLayout);
    expect(new Set(tops).size, "both buttons on one line").toBe(1);
    expect(freeAtStart, "free space left of the buttons").toBeGreaterThan(40);
  });

  test("refuses to delete the only schedule of the term (SC-10)", async ({ page, openDemo }) => {
    await openDemo("/app/schedule", { scenario: "empty" });
    await picker(page).click();
    await page.getByRole("menuitem", { name: "Delete Winter 2027" }).click();
    await expect(page.getByText("You need at least one schedule.")).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test("shows only the new term’s schedules after the term changes (SC-15)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("button", { name: /^Term\s*Winter 2027/i }).click();
    await page.getByRole("menuitemradio", { name: /^Spring 2027/ }).click();
    await expect(picker(page)).toHaveText(/Spring 2027/, { timeout: 15_000 });
    await picker(page).click();
    await expect(page.getByRole("menuitemradio")).toHaveCount(1);
    await expect(page.getByRole("menuitemradio", { name: /Plan A|Backup/ })).toHaveCount(0);
  });
});

test.describe("Plan A’s week", () => {
  test("draws the week as designed: blocks by time and type, conflict 01 ringed and numbered, the shelf, the legend and the panel; axe passes in both themes (SC-16 to SC-20, SC-22, SC-24, SC-27, SC-28)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await expect(page.getByRole("heading", { level: 2, name: "Jan 11 – 15, 2027" })).toBeVisible();
    await expect(page.getByText("Week 1 · classes run Jan 11 to Apr 12")).toBeVisible();
    await expect(week(page).locator(".sc-day")).toHaveText([/^Mon/, /^Tue/, /^Wed/, /^Thu/, /^Fri/]);
    await expect(week(page).locator(".sc-gutter span").first()).toHaveText("08:00");
    await expect(week(page).locator(".sc-gutter span").last()).toHaveText("18:00");
    const cs479 = week(page).getByRole("button", { name: "CS 479 LEC 003, Mon 16:00 to 17:20, 67 of 67 seats taken, full, conflict 01" });
    const tutorial = week(page).getByRole("button", { name: /^MATH 135 TUT 101, Mon/ });
    await expect(cs479).toHaveAttribute("data-conflict", "");
    await expect(cs479).toContainText("LEC 003");
    await expect(tutorial).toHaveAttribute("data-type", "TUT");
    // Tuesday and Thursday, never Tuesday twice (SC-22): "TTh" is two days.
    await expect(week(page).getByRole("button", { name: /^CS 341 LEC 001, (Tue|Thu)/ })).toHaveCount(2);
    await expect(week(page).getByRole("button", { name: /^CS 341 LEC 001, Thu 10:00 to 11:20/ })).toBeVisible();
    // Side by side, never covering each other (SC-28).
    const left = await cs479.boundingBox();
    const right = await tutorial.boundingBox();
    expect(left !== null && right !== null && left.x + left.width <= right.x).toBe(true);
    await expect(week(page).getByText("1 conflict")).toBeVisible();
    await expect(page.getByRole("region", { name: "No set time" }).getByRole("button", { name: /^BET 210 LEC 081/ })).toBeVisible();
    await expect(week(page).getByRole("button", { name: /^BET 210/ })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Legend" })).toContainText("Lecture");
    await expect(page.getByRole("group", { name: "Legend" })).toContainText("Tutorial");
    await axe(page, "light", "dark");
    expect(consoleErrors).toEqual([]);
  });

  test("prints only the lines each block holds, none squeezed or cut, once rooms and instructors are posted (owner report 2026-12-01)", async ({ page, openDemo, isMobile }) => {
    await openDemo(PLAN_A, { scenario: "posted" });
    await expect(picker(page)).toHaveText(/Plan A/);
    if (isMobile) await page.getByRole("radio", { name: "Week" }).click();
    const econ = week(page).getByRole("button", { name: /^ECON 101 LEC 002, Wed/ });
    await expect(econ).toBeVisible();
    if (isMobile) {
      // The compact week prints codes, and nothing in the halves of a conflict.
      await expect(econ).toContainText("ECON 101");
      const half = "CS 479 LEC 003, Mon 16:00 to 17:20, 67 of 67 seats taken, full, conflict 01";
      await expect(week(page).getByRole("button", { name: half })).toHaveText(half);
    } else {
      // 80 minutes: code, section, time, then the room with the instructors; 50 minutes: code and section.
      // The printed lines only: the hover card inside the button says everything.
      const printed = (block: Locator) => block.locator(":scope > span:not(.sr-only, .sc-pop)");
      await expect(printed(econ)).toHaveText(["ECON 101", "LEC 002", "14:30–15:50", "MC 2066 · Lutz-Alexander Busch, Nafeez Fatima"]);
      await expect(printed(week(page).getByRole("button", { name: /^MATH 135 LEC 001, Wed/ }))).toHaveText(["MATH 135", "LEC 001"]);
    }
    expect(await page.evaluate<string[]>(CUT_LINES)).toEqual([]);
    if (isMobile) return;
    await page.getByRole("radio", { name: "Day" }).click();
    await expect(week(page).getByRole("button", { name: /^ECON 101 LEC 002, Mon/ })).toContainText("LEC 002 · MC 2066 · Lutz-Alexander Busch, Nafeez Fatima");
    expect(await page.evaluate<string[]>(CUT_LINES)).toEqual([]);
  });

  test("moves by a week, a day or a month, and Today returns to the current date (SC-16, SC-17)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("button", { name: "Next week" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Jan 18 – 22, 2027" })).toBeVisible();
    await page.getByRole("radio", { name: "Day" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Mon Jan 18, 2027" })).toBeVisible();
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Tue Jan 19, 2027" })).toBeVisible();
    await page.getByRole("radio", { name: "Month" }).click();
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
    await page.getByRole("radio", { name: "Week" }).click();
    await page.getByRole("button", { name: "Today" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Nov 23 – 27, 2026" })).toBeVisible();
    await expect(week(page).locator(".sc-day[aria-current=date]")).toContainText("Today");
  });

  test("tells a test from a conflict and shows a one-day test in its own week only (SC-21, SC-23)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    // CS 341's midterm (TST 201, Mon Feb 22 18:00), added through the demo backend as the course page would.
    await page.evaluate(`(async () => {
      const response = await fetch("/api/schedules/412/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer demo-token" },
        body: JSON.stringify({
          section_id: 5912,
          course_id: "CS 341",
          section_code: "TST 201",
          professor: null,
          day_pattern: "M",
          start_time: "18:00",
          end_time: "19:50",
          location: null,
          seats_current: 0,
          seats_capacity: 0,
        }),
      });
      if (!response.ok) throw new Error("Adding the test failed: " + response.status);
    })()`);
    // The list is fresh for 30 s; a minute later, coming back to the tab reads it again.
    await page.clock.setFixedTime(new Date(TODAY.getTime() + 60_000));
    await page.evaluate(`window.dispatchEvent(new Event("visibilitychange"))`);
    await page.getByRole("radio", { name: "Month" }).click();
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("button", { name: /^Monday Feb 22/ }).click();
    const test201 = week(page).getByRole("button", { name: /^CS 341 TST 201, Mon 18:00 to 19:50/ });
    await expect(test201).toBeVisible({ timeout: 10_000 });
    await expect(test201).toHaveAttribute("data-type", "TST");
    await expect(test201).not.toHaveAttribute("data-conflict");
    await page.getByRole("radio", { name: "Week" }).click();
    await expect(test201).toBeVisible();
    await page.getByRole("button", { name: "Next week" }).click();
    await expect(week(page).getByRole("button", { name: /^CS 341 TST 201/ })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Legend" })).toContainText("Test");
  });

  test("pays a block’s detail out on hover and opens its details on click, with the course page and Remove (SC-33, SC-34)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    const block = week(page).getByRole("button", { name: /^CS 341 LEC 001, Tue/ });
    await block.hover();
    await expect(block.locator(".sc-pop")).toBeVisible();
    await expect(block.locator(".sc-pop")).toContainText("Room, instructor TBA");
    await block.click();
    const details = page.getByRole("dialog", { name: "CS 341 LEC 001" });
    await expect(details).toContainText("CS 341 Algorithms");
    await expect(details).toContainText("LEC 001 · Lecture · class 5607");
    await expect(details).toContainText("Tue Thu 10:00–11:20");
    await expect(details).toContainText("Jan 11 – Apr 12, 2027");
    await expect(details).toContainText("Not posted");
    await expect(details.getByRole("button", { name: "Remove LEC 001" })).toBeVisible();
    await details.getByRole("link", { name: "Open CS 341" }).click();
    await expect(page).toHaveURL(/\/app\/courses\/CS%20341$/);
  });

  test("removes a section at once and says so (SC-35, SC-36)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await week(page).getByRole("button", { name: /^MATH 135 TUT 101, Mon/ }).click();
    await page.getByRole("dialog", { name: "MATH 135 TUT 101" }).getByRole("button", { name: "Remove TUT 101" }).click();
    await expect(week(page).getByRole("button", { name: /^MATH 135 TUT 101/ })).toHaveCount(0);
    await expect(page.getByText("Removed MATH 135 TUT 101 from Plan A.")).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Conflicts/ })).toHaveCount(0);
    await expect(page.getByText("No conflicts")).toBeVisible();
  });

  test("puts a removed section back with the toast’s Undo (SC-36)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await week(page).getByRole("button", { name: /^MATH 135 TUT 101, Mon/ }).click();
    await page.getByRole("dialog", { name: "MATH 135 TUT 101" }).getByRole("button", { name: "Remove TUT 101" }).click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Removed MATH 135 TUT 101 from Plan A." });
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Put MATH 135 TUT 101 back in Plan A.")).toBeVisible();
    await expect(week(page).getByRole("button", { name: /^MATH 135 TUT 101, Mon/ })).toBeVisible();
  });

  test("shows the day and the month, opens a day from the month, and passes axe on both (SC-16, SC-17, SC-32)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("radio", { name: "Day" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Mon Jan 11, 2027" })).toBeVisible();
    await expect(week(page).getByRole("button", { name: /^CS 479 LEC 003/ })).toContainText("Neural Networks");
    await axe(page, "light", "dark");
    await page.getByRole("radio", { name: "Month" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "January 2027" })).toBeVisible();
    const heads = page.locator(".sc-mhead");
    await expect(heads).toHaveText(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    const monday = page.getByRole("button", { name: /^Monday Jan 11, 4 classes, 1 conflict, first day of classes/ });
    await expect(monday.locator(".sc-mchip")).toHaveCount(3);
    await expect(monday).toContainText("+1 more");
    await page.getByRole("button", { name: /^Wednesday Jan 13/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Wed Jan 13, 2027" })).toBeVisible();
    await page.getByRole("radio", { name: "Month" }).click();
    await axe(page, "light", "dark");
    expect(consoleErrors).toEqual([]);
  });

  test("chooses days and hours in the display settings: the grid never breaks, Fit grows it, and with Fit off it names what falls outside (SC-26, SC-29 to SC-31)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("button", { name: "Days, hours and labels" }).click();
    const settings = page.getByRole("dialog", { name: "Days, hours and labels" });
    await settings.getByRole("radio", { name: "Every day" }).click();
    await expect(week(page).locator(".sc-day")).toHaveCount(7);
    await settings.getByRole("radio", { name: "Mon to Fri" }).click();
    await expect(week(page).locator(".sc-day")).toHaveCount(5);
    await settings.getByRole("combobox", { name: "From" }).click();
    await page.getByRole("option", { name: "11:00" }).click();
    // Fit to my classes is on: the grid still starts at 10:00 for CS 341 (SC-29).
    await expect(week(page).locator(".sc-gutter span").first()).toHaveText("10:00");
    await settings.getByRole("checkbox", { name: "Fit to my classes" }).uncheck();
    await settings.getByRole("combobox", { name: "To" }).click();
    await expect(page.getByRole("option", { name: "Midnight" })).toBeVisible();
    await page.getByRole("option", { name: "16:00" }).click();
    // The start can never reach the end (SC-31).
    await settings.getByRole("combobox", { name: "From" }).click();
    await expect(page.getByRole("option", { name: "16:00" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await settings.getByRole("button", { name: "Close" }).click();
    await expect(week(page).locator(".sc-gutter span").first()).toHaveText("11:00");
    await expect(page.getByText(/classes are outside 11:00–16:00, the hours you chose\./)).toBeVisible();
    await expect(page.getByText(/Nothing is removed from Plan A\./)).toBeVisible();
    await page.getByRole("button", { name: "Show all hours" }).click();
    await expect(page.getByText(/classes are outside/)).toHaveCount(0);
  });

  test("remembers each schedule’s view, never the date, and ignores a stored view it cannot read (SC-48 to SC-50)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("radio", { name: "Day" }).click();
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Tue Jan 12, 2027" })).toBeVisible();
    await openPlanA(page, openDemo);
    await expect(page.getByRole("radio", { name: "Day" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("heading", { level: 2, name: "Mon Jan 11, 2027" })).toBeVisible();
    // A stored view from a future or broken build: an unknown mode, hours out of range, a bad memory of the last schedule.
    await page.evaluate(`(() => {
      const key = Object.keys(localStorage).find((name) => name.endsWith(":schedule-ui"));
      if (key === undefined) throw new Error("No stored schedule view");
      localStorage.setItem(key, JSON.stringify({ version: 1, state: { views: { "412": { mode: "fortnight", hours: { from: 30, to: -2 } } }, lastActiveByTerm: "nope" } }));
    })()`);
    await openPlanA(page, openDemo);
    await expect(page.getByRole("radio", { name: "Week" })).toHaveAttribute("aria-checked", "true");
    await expect(week(page).getByRole("button", { name: /^CS 479 LEC 003, Mon/ })).toBeVisible();
  });

  test("resizes the panel by pointer and keeps the width (SC-51)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    const handle = panel(page).getByRole("separator", { name: "Panel width" });
    const box = await handle.boundingBox();
    if (box === null) throw new Error("No panel handle");
    const start = box.x + box.width / 2;
    await page.mouse.move(start, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(start - 100, box.y + 200, { steps: 4 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute("aria-valuenow", "444");
    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    await expect(panel(page).getByRole("separator", { name: "Panel width" })).toHaveAttribute("aria-valuenow", "444");
  });

  test("works from the keyboard: blocks in day then time order, details on Enter, the menu and the views (G-21)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    const first = week(page).getByRole("button", { name: /^CS 479 LEC 003, Mon/ });
    await first.focus();
    await expect(first.locator(".sc-pop")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(week(page).getByRole("button", { name: /^MATH 135 TUT 101, Mon/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "MATH 135 TUT 101" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await picker(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.getByRole("radio", { name: "Week" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Month" })).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("the panel", () => {
  test("lists each course with its colour, code and sections, and removes a whole course after asking, with one toast (SC-37, SC-40)", async ({ page, openDemo }) => {
    await openPlanA(page, openDemo);
    const courses = panel(page).getByRole("region", { name: /^Courses/ });
    await expect(courses.getByRole("listitem")).toHaveCount(5);
    await expect(courses.getByRole("link", { name: "CS 341" })).toHaveAttribute("href", "/app/courses/CS%20341");
    await expect(courses).toContainText("LEC 001, TUT 101");
    await courses.getByRole("button", { name: "Remove CS 341 from Plan A" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove CS 341 from Plan A?" });
    await expect(confirm).toContainText("LEC 001 and TUT 101");
    await confirm.getByRole("button", { name: "Remove CS 341" }).click();
    await expect(page.getByText("Removed CS 341 from Plan A.")).toBeVisible();
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(1);
    await expect(courses.getByRole("listitem")).toHaveCount(4);
    await expect(page.getByRole("button", { name: /^CS 341/ })).toHaveCount(0);
  });

  test("gives each course one colour in every view, picked from eight named ones and remembered (SC-38, SC-39)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await panel(page).getByRole("button", { name: /^Colour for CS 341: Sky/ }).click();
    const colours = page.getByRole("radiogroup", { name: "Colour for CS 341" });
    await expect(colours.getByRole("radio")).toHaveCount(8);
    for (const name of ["Sky", "Iris", "Rose", "Lemon", "Aqua", "Plum", "Stone", "Steel"]) await expect(colours).toContainText(name);
    await colours.getByRole("radio", { name: /^Plum/ }).click();
    await expect(week(page).getByRole("button", { name: /^CS 341 LEC 001, Tue/ })).toHaveAttribute("data-c", "6");
    await page.getByRole("radio", { name: "Month" }).click();
    await expect(page.locator(".sc-mchip").filter({ hasText: "CS 341" }).first()).toHaveAttribute("data-c", "6");
    await openPlanA(page, openDemo);
    await expect(panel(page).getByRole("button", { name: /^Colour for CS 341: Plum/ })).toBeVisible();
  });

  test("names conflict 01 in words with a Remove for each section, lists the warnings and the walks, and links to Quest (SC-41 to SC-45, SC-47)", async ({ page, openDemo }) => {
    await openPlanA(page, openDemo);
    const conflicts = panel(page).getByRole("region", { name: /^Conflicts/ });
    await expect(conflicts).toContainText("CS 479 LEC 003 and MATH 135 TUT 101 overlap on Mon, 16:00 to 17:20.");
    await expect(conflicts.getByRole("button", { name: "Remove CS 479 LEC 003" })).toBeVisible();
    await expect(conflicts.getByRole("button", { name: "Remove MATH 135 TUT 101" })).toBeVisible();
    const warnings = panel(page).getByRole("region", { name: /^Warnings/ });
    await expect(warnings).toContainText("CS 341: Missing required TST section.");
    await expect(warnings).toContainText("BET 210 LEC 081 is full (250/250).");
    const walks = panel(page).getByRole("region", { name: /^Walking times/ });
    await expect(walks.getByRole("listitem")).toHaveCount(3);
    await expect(walks.getByRole("listitem").first()).toContainText("? min");
    await expect(walks.getByRole("listitem").first()).toContainText("Mon Wed · 10 min gap");
    await expect(walks).toContainText("Walks show ? min until UW posts rooms.");
    const quest = panel(page).getByRole("link", { name: /Open Quest/ });
    await expect(quest).toHaveAttribute("href", "https://quest.pecs.uwaterloo.ca/");
    await expect(quest).toHaveAttribute("target", "_blank");
    await conflicts.getByRole("button", { name: "Remove MATH 135 TUT 101" }).click();
    await expect(panel(page).getByRole("region", { name: /^Conflicts/ })).toHaveCount(0);
    await expect(page.getByText("No conflicts")).toBeVisible();
  });

  test("says why there are no walks and no export for an empty schedule (SC-45, SC-53)", async ({ page, openDemo }) => {
    await openDemo("/app/schedule", { scenario: "empty" });
    await expect(panel(page).getByRole("region", { name: /^Walking times/ })).toContainText("Add at least 2 in-person courses to see walking times.");
    await expect(panel(page).getByRole("button", { name: "Export to calendar (.ics)" })).toBeDisabled();
    await expect(panel(page)).toContainText("No courses to export");
  });
});

test.describe("export", () => {
  test("downloads Plan_A.ics with the right weekdays, times and dates, and a time zone, and copies the class numbers (SC-53 to SC-59)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await openPlanA(page, openDemo);
    await panel(page).getByRole("button", { name: "Export Plan A" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /Calendar file/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Plan_A.ics");
    await expect(page.getByText("Downloaded Plan_A.ics")).toBeVisible();
    const ics = (await readFile(await file.path(), "utf8")).replace(/\r\n /g, "");
    expect(ics).toContain("BEGIN:VTIMEZONE\r\nTZID:America/Toronto");
    expect(ics).toContain("SUMMARY:CS 341 LEC 001\r\n");
    // TTh starts on its first Tuesday and repeats Tuesday and Thursday (SC-54).
    expect(ics).toContain("DTSTART;TZID=America/Toronto:20270112T100000");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270413T035959Z");
    // MWF is Monday, Wednesday and Friday from the first Monday.
    expect(ics).toMatch(/DTSTART;TZID=America\/Toronto:20270111T133000\r\nDTEND;TZID=America\/Toronto:20270111T142000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270413T035959Z/);
    // Whole minutes (SC-56), and the last class included (SC-55: April 12 ends at 03:59:59 UTC on the 13th).
    expect(ics).toContain("DTEND;TZID=America/Toronto:20270111T172000");
    expect(ics).not.toContain("BET 210");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(6);
    expect(ics.match(/DTSTAMP:/g)).toHaveLength(6);
    expect(ics).not.toMatch(/SUMMARY:\S+ \d+ (LEC|TUT) (LEC|TUT)/);
    await panel(page).getByRole("button", { name: "Export Plan A" }).click();
    await page.getByRole("menuitem", { name: /Copy class numbers for Quest/ }).click();
    await expect(page.getByText("Copied 7 class numbers for Quest")).toBeVisible();
    expect(await page.evaluate<string>("navigator.clipboard.readText()")).toBe("4904, 5607, 5997, 8503, 3105, 5646, 6247");
  });
});

test.describe("export with a long schedule name (release rehearsal, 2026-11-27)", () => {
  for (const kind of ["spaced", "unbroken"] as const) {
    const name = LONG_NAMES[kind];
    test(`keeps “Export <the ${kind} ${name.length}-character name>” to one line inside its button, the whole name in its tooltip and in the menu, at 1280, 390 and 360px`, async ({ page, openDemo, isMobile }) => {
      onDesktop(isMobile);
      test.slow();
      await openPlanA(page, openDemo);
      // Plan A keeps its sections, so the export button is the one that names the schedule.
      await picker(page).click();
      await page.getByRole("menuitem", { name: "Rename Plan A" }).click();
      await page.getByRole("dialog", { name: "Rename Plan A" }).getByRole("textbox", { name: "Name" }).fill(name);
      await page.keyboard.press("Enter");
      await expect(picker(page)).toHaveAccessibleName(`Schedule: ${name}`);
      const exportButton = panel(page).getByRole("button", { name: `Export ${name}` });
      for (const width of FIT_WIDTHS) {
        const at = `at ${width}px`;
        await page.setViewportSize({ width, height: 800 });
        await exportButton.scrollIntoViewIfNeeded();
        await noSidewaysScroll(page);
        await expect(exportButton).toHaveAttribute("title", `Export ${name}`);
        expect(await exportButton.locator("span").first().evaluate(isTruncated), `the label ends in an ellipsis ${at}`).toBe(true);
        expect(await exportButton.evaluate(overflowProblems, { allowTruncation: true }), at).toEqual([]);
        expect(await heightOf(exportButton), `one line ${at}`).toBeLessThanOrEqual(44);
        await exportButton.click();
        const menu = page.getByRole("menu");
        await expect(menu.getByText(`Export ${name}`, { exact: true })).toBeVisible();
        expect(await menu.evaluate(overflowProblems), `the menu ${at}`).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
      }
    });
  }
});

test.describe("Schedule AI", () => {
  test("opens from Ask AI and closes from its own head; a new conversation offers three starters that fill the box and send nothing (AI-01 to AI-04)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(page.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeVisible();
    await expect(composer(page)).toHaveAttribute("placeholder", /Ask about Plan A/);
    await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
    await page.getByRole("button", { name: "Add CS 135" }).click();
    await expect(composer(page)).toHaveValue("Add CS 135");
    await expect(page.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeVisible();
    await expect(panel(page).getByText("10 / 2000")).toBeVisible();
    await axe(page, "light", "dark");
    await panel(page).getByRole("button", { name: "Plan A details" }).click();
    await expect(panel(page).getByRole("region", { name: /^Conflicts/ })).toBeVisible();
    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(composer(page)).toHaveValue("Add CS 135");
    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(composer(page)).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });

  test("from a question to an applied change: the card, P1 written on the week, Apply and the tick; the next question continues the thread, which the history lists at once (AI-06 to AI-08, AI-20, PC-12, PC-15)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await picker(page).click();
    await page.getByRole("menuitem", { name: "New schedule" }).click();
    await page.getByRole("button", { name: "Create schedule" }).click();
    await expect(picker(page)).toHaveText(/Schedule 3/);
    await openAi(page);
    await toastsGone(page);
    await ask(page, "Add CS 341", "Schedule 3");
    await expect(composer(page, "Schedule 3")).toHaveValue("");
    await expect(panel(page).getByText("Add CS 341", { exact: true })).toBeVisible();
    const card = panel(page).getByRole("group", { name: "Proposed changes" });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(panel(page)).not.toContainText("schedule_changes");
    const proposed = week(page).locator("[data-proposed]").first();
    await expect(proposed).toContainText("Proposed");
    await expect(week(page).getByRole("img", { name: "P1" })).toBeVisible();
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(panel(page).getByRole("button", { name: /open now/ })).toHaveCount(1);
    await panel(page).getByRole("button", { name: "Back to the conversation" }).click();
    await axe(page, "dark");
    await card.getByRole("button", { name: /^Apply/ }).click();
    await expect(panel(page).getByRole("group", { name: "Applied changes" })).toBeVisible({ timeout: 15_000 });
    await expect(week(page).locator("[data-proposed]")).toHaveCount(0);
    await expect(week(page).getByRole("button", { name: /^CS 341 LEC/ }).first()).toBeVisible();
    // The pen ticks each applied section once; the P-numbers are gone with the proposals.
    await expect(week(page).getByRole("img", { name: "P1" })).toHaveCount(0);
    await expect(week(page).locator("[data-pen]")).toHaveCount(2);
    await ask(page, "Thanks. Anything else?", "Schedule 3");
    await expect(panel(page).getByText("Thanks. Anything else?", { exact: true })).toBeVisible();
    await expect(panel(page).getByText("18 of 20 messages left")).toBeVisible({ timeout: 15_000 });
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(panel(page).getByRole("listitem")).toHaveCount(1);
    expect(consoleErrors).toEqual([]);
  });

  test("opens a past conversation and continues it, starts a new one clean that the history lists at once, keeps each schedule’s conversation its own, and deletes one after asking (AI-09 to AI-13, AI-20)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await openAi(page);
    const rows = panel(page).getByRole("listitem");

    // The conversation Plan A already has: opening it loads it, and the next question continues it (AI-10, AI-11).
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(rows).toHaveCount(1);
    await rows.first().getByRole("button", { name: /^Schedule AI — Plan A/ }).click();
    await expect(panel(page).getByText("Can you fix the conflict between CS 479 and my MATH 135 tutorial?", { exact: true })).toBeVisible();
    await expect(panel(page).getByText("19 of 20 messages left")).toBeVisible();
    await ask(page, "Would LEC 002 work instead?");
    await expect(panel(page).getByText("18 of 20 messages left")).toBeVisible({ timeout: 15_000 });
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("open now");
    await panel(page).getByRole("button", { name: "Back to the conversation" }).click();

    // New conversation clears the thread and the box; its first question lists it at once (AI-13, AI-20).
    await composer(page).fill("half a question");
    await panel(page).getByRole("button", { name: "New conversation" }).click();
    await expect(page.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeVisible();
    await expect(composer(page)).toHaveValue("");
    await ask(page, "What about Friday?");
    await expect(panel(page).getByText("19 of 20 messages left")).toBeVisible({ timeout: 15_000 });
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(rows).toHaveCount(2);

    // Backup has a conversation of its own, empty; Plan A's comes back with Plan A (AI-09).
    await picker(page).click();
    await page.getByRole("menuitemradio", { name: /^Backup/ }).click();
    await openAi(page);
    await expect(page.getByRole("heading", { name: "Ask Schedule AI about Backup (mostly online)" })).toBeVisible();
    // A long name gives way in the head; the panel never grows past its own width.
    expect(await page.evaluate<number>(`(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.querySelector(".sc-panel"))`)).toBe(0);
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(panel(page).getByText("No chat history yet for this schedule.")).toBeVisible();
    await picker(page).click();
    await page.getByRole("menuitemradio", { name: /^Plan A/ }).click();
    await expect(panel(page)).toContainText("You asked: “What about Friday?”");
    await panel(page).getByRole("button", { name: /^Open the conversation about Plan A/ }).click();
    await expect(panel(page).getByText("What about Friday?", { exact: true })).toBeVisible();

    // Delete is a button of its own that asks first; deleting the open conversation starts a new one (AI-12, BUG-14).
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await rows.filter({ hasText: "open now" }).getByRole("button", { name: /^Delete the conversation/ }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete this conversation?" });
    await confirm.getByRole("button", { name: "Delete conversation" }).click();
    await expect(page.getByText("Conversation deleted.")).toBeVisible();
    await expect(rows).toHaveCount(1);
    await expect(rows.filter({ hasText: "open now" })).toHaveCount(0);
    await panel(page).getByRole("button", { name: "Back to the conversation" }).click();
    await expect(page.getByRole("heading", { name: "Ask Schedule AI about Plan A" })).toBeVisible();
  });

  test("attaches files by the picker, names a refused one, uploads before sending, and shows the file on the question (AI-05, AI-14, AI-15)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openPlanA(page, openDemo);
    await openAi(page);
    const input = panel(page).locator('input[type="file"]');
    await input.setInputFiles([
      { name: "audit.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 demo") },
      { name: "notes.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("demo") },
    ]);
    await expect(panel(page).getByRole("button", { name: "Remove audit.pdf" })).toBeVisible();
    await expect(panel(page)).toContainText("notes.docx wasn’t attached.");
    await ask(page, "Read my audit");
    await expect(panel(page).getByText("Read my audit", { exact: true })).toBeVisible();
    await expect(panel(page).getByText("19 of 20 messages left")).toBeVisible({ timeout: 15_000 });
    await expect(panel(page).getByText("audit.pdf")).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "Remove audit.pdf" })).toHaveCount(0);
  });

  test("keeps a question on its way when the student leaves the page and comes back (AI-16)", async ({ page, openDemo, isMobile }) => {
    onDesktop(isMobile);
    await openDemo(PLAN_A, { scenario: "slow" });
    await expect(picker(page)).toHaveText(/Plan A/, { timeout: 20_000 });
    await openAi(page);
    await ask(page, "Is my week balanced?");
    await expect(panel(page).getByText("Waiting for Schedule AI")).toBeVisible();
    await page.getByRole("link", { name: /^Courses/ }).first().click();
    await expect(page).toHaveURL(/\/app\/courses/);
    await page.getByRole("link", { name: /^Schedule/ }).first().click();
    await expect(panel(page).getByText("Is my week balanced?")).toBeVisible({ timeout: 20_000 });
    await expect(panel(page).getByText("19 of 20 messages left")).toBeVisible({ timeout: 20_000 });
  });

  test("shows the server’s sentence at a limit, the next step instead of the box, and a read-only conversation (AI-17)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onDesktop(isMobile);
    await openDemo(PLAN_A, { scenario: "ai-limit" });
    await openAi(page);
    await ask(page, "Resolve conflicts");
    await expect(panel(page).getByText(/30-conversation limit/).first()).toBeVisible({ timeout: 15_000 });
    await expect(composer(page)).toHaveCount(0);
    await panel(page).getByRole("button", { name: "Open conversations" }).click();
    await panel(page).getByRole("button", { name: /read-only/ }).first().click();
    await expect(panel(page).getByText(/so it is read-only\./)).toBeVisible({ timeout: 15_000 });
    await axe(page, "light");
    expect(unexpected(consoleErrors)).toEqual([]);
  });

  test("a turn the server reports failed (200 with status error) is the designed error row with Retry and the question back, never the apology; Retry continues its thread and answers (rehearsal 2026-11-27)", async ({
    page,
    openDemo,
    isMobile,
    consoleErrors,
  }) => {
    onDesktop(isMobile);
    await openDemo(PLAN_A, { scenario: "ai-error" });
    await openAi(page);
    await ask(page, "Resolve conflicts");
    const row = panel(page).getByRole("alert");
    await expect(row).toContainText("Schedule AI couldn’t answer that one.", { timeout: 15_000 });
    await expect(row).toContainText("Your question is back in the box below. Plan A is unchanged.");
    await expect(composer(page)).toHaveValue("Resolve conflicts");
    await expect(panel(page)).not.toContainText("encountered an error");
    await axe(page, "light");
    await row.getByRole("button", { name: "Retry" }).click();
    await expect(panel(page).getByText(/overlap, and no other section of either course fits/)).toBeVisible({ timeout: 15_000 });
    await expect(panel(page).getByText("It didn’t count toward this conversation’s 20 messages.")).toBeVisible();
    await expect(composer(page)).toHaveValue("");
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    // Plan A's earlier conversation and the one the failed turn started: the retry made none.
    await expect(panel(page).getByRole("listitem")).toHaveCount(2);
    expect(consoleErrors).toEqual([]);
  });

  test("says Schedule AI is unavailable, puts the question back, and Retry continues the thread the server made (AI-18, AI-19)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onDesktop(isMobile);
    await openDemo(PLAN_A, { scenario: "schedule-ai-down" });
    await openAi(page);
    await ask(page, "Resolve conflicts");
    await expect(panel(page).getByText("Schedule AI is unavailable right now.")).toBeVisible({ timeout: 15_000 });
    await expect(composer(page)).toHaveValue("Resolve conflicts");
    await expect(panel(page)).not.toContainText("Error:");
    await axe(page, "light");
    await panel(page).getByRole("button", { name: /Retry|Try again/ }).click();
    await expect(panel(page).getByText("Schedule AI is unavailable right now.")).toBeVisible({ timeout: 15_000 });
    // Plan A's earlier conversation and the one the server made for this question: the retry made none.
    await panel(page).getByRole("button", { name: "Conversations" }).click();
    await expect(panel(page).getByRole("listitem")).toHaveCount(2);
    await expect(panel(page).getByRole("listitem").filter({ hasText: "open now" })).toHaveCount(1);
    expect(unexpected(consoleErrors)).toEqual([]);
  });

  for (const [kind, message] of Object.entries(LONG_MESSAGES)) {
    test(`breaks a ${message.length}-character ${kind} question inside the panel, in the conversation and in “You asked”: no sideways scroll at 1280, 390 and 360px (G-23, ruling 12B)`, async ({
      page,
      openDemo,
      isMobile,
      consoleErrors,
    }) => {
      await openPlanA(page, openDemo);
      await openAi(page);
      await ask(page, message);
      await expect(panel(page).getByText("19 of 20 messages left")).toBeVisible({ timeout: 15_000 });
      await aiPartFits(page, isMobile, panel(page).getByText(message, { exact: true }).locator(".."));
      // Closed, the conversation leaves its question quoted at the top of the panel.
      await panel(page).getByRole("button", { name: "Plan A details" }).click();
      const asked = panel(page).getByText(`“${message}”`);
      await expect(asked).toBeVisible();
      await aiPartFits(page, isMobile, asked);
      expect(consoleErrors).toEqual([]);
    });
  }

  for (const kind of ["spaced", "unbroken"] as const) {
    const name = LONG_NAMES[kind];
    test(`keeps the ${kind} ${name.length}-character schedule name inside Schedule AI and the page head with changes waiting, at 1280, 390 and 360px (G-23, ruling 12B)`, async ({
      page,
      openDemo,
      isMobile,
      consoleErrors,
    }) => {
      await openPlanA(page, openDemo);
      await createSchedule(page, name);
      await openAi(page);
      await expect(panel(page).getByRole("heading", { name: `Ask Schedule AI about ${name}` })).toBeVisible();
      await aiPartFits(page, isMobile);
      // The empty box's hint names the schedule on one line ending in an ellipsis (it took four lines in
      // the rehearsal, then was clipped mid-word in the rerun). Chrome draws a placeholder's ellipsis
      // from the box's own text-overflow, with the hint kept to one line that hides what overflows.
      await expect(composer(page, name)).toHaveAttribute("placeholder", `Ask about ${name}`);
      for (const width of isMobile ? [390, 360] : [1280]) {
        await page.setViewportSize({ width, height: 800 });
        expect(await heightOf(composer(page, name)), `the empty box at ${width}px`).toBeLessThanOrEqual(44);
        expect(await composer(page, name).evaluate(placeholderEnding), `the hint’s ending at ${width}px`).toEqual({
          box: "ellipsis",
          hint: { textOverflow: "ellipsis", whiteSpace: "nowrap", overflow: "hidden" },
        });
      }
      await ask(page, "Add CS 135", name);
      await expect(panel(page).getByRole("group", { name: "Proposed changes" })).toBeVisible({ timeout: 15_000 });
      // The page head's picker gives way to the changes waiting, ending the name in an ellipsis.
      await expect(page.getByRole("button", { name: /^P1 P2 2 changes waiting$/ })).toBeVisible();
      await aiPartFits(page, isMobile, page.locator("#main-content header").first(), { allowTruncation: true });
      await panel(page).getByRole("button", { name: `${name} details` }).click();
      await expect(panel(page).getByRole("button", { name: `Open the conversation about ${name}` })).toBeVisible();
      await aiPartFits(page, isMobile);
      expect(consoleErrors).toEqual([]);
    });
  }
});

test.describe("on a 360px phone", () => {
  test("opens on the day agenda, keeps every part of the page reachable, with 44px targets and no sideways scroll; axe passes (SC-52, G-23)", async ({ page, openDemo, isMobile, consoleErrors }) => {
    onPhone(isMobile);
    await openPlanA(page, openDemo);
    await expect(page.getByRole("radio", { name: "Day" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("heading", { level: 2, name: "Jan 11 – 15, 2027" })).toBeVisible();
    const days = page.getByRole("tablist", { name: "Day" });
    await expect(days.getByRole("tab")).toHaveCount(5);
    const agenda = page.getByRole("tabpanel");
    await expect(agenda).toContainText("Monday");
    const remove = agenda.getByRole("button", { name: "Remove CS 479 LEC 003" });
    expect(await heightOf(remove)).toBeGreaterThanOrEqual(44);
    // The course code keeps a text-height line, so the row stays as compact as drawn, and gets its
    // 44px from an invisible hit area around it (spec j).
    const course = agenda.getByRole("link", { name: "CS 479" });
    expect(await heightOf(course)).toBeLessThan(30);
    const line = await course.boundingBox();
    if (line === null) throw new Error("The agenda’s CS 479 link has no box");
    const x = line.x + line.width / 2;
    const top = line.y + line.height / 2 - 21;
    const bottom = line.y + line.height / 2 + 21;
    // A string, as noSidewaysScroll's: the e2e project has no DOM types.
    const linkAt = (y: number) => page.evaluate<string>(`document.elementFromPoint(${x}, ${y})?.closest("a")?.textContent ?? ""`);
    expect([await linkAt(top), await linkAt(bottom)]).toEqual(["CS 479", "CS 479"]);
    await days.getByRole("tab", { name: /^Tue/ }).click();
    await expect(agenda).toContainText("Tuesday");
    await noSidewaysScroll(page);
    for (const name of [/^Schedule AI/, /^Conflicts/, /^Warnings/, /^Courses/, /^Walking times/, /^Export/]) {
      await expect(panel(page).getByRole("heading", { name })).toBeAttached();
    }
    await axe(page, "light", "dark");
    expect(consoleErrors).toEqual([]);
  });

  test("shows the compact week and the month with the chosen day listed under it (spec f, phone)", async ({ page, openDemo, isMobile }) => {
    onPhone(isMobile);
    await openPlanA(page, openDemo);
    await page.getByRole("radio", { name: "Week" }).click();
    await expect(week(page).getByRole("button", { name: /^CS 479 LEC 003, Mon/ })).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByRole("radio", { name: "Month" }).click();
    await page.getByRole("button", { name: /^Wednesday Jan 13/ }).click();
    await expect(page.getByRole("heading", { level: 3, name: /Wednesday/ })).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page, "light", "dark");
  });

  test("asks Schedule AI from the panel on a phone, with the composer inside the screen (SC-52, AI-01)", async ({ page, openDemo, isMobile }) => {
    onPhone(isMobile);
    await openPlanA(page, openDemo);
    await openAi(page);
    await expect(composer(page)).toBeVisible();
    await noSidewaysScroll(page);
    await ask(page, "Add CS 135");
    await expect(panel(page).getByText("19 of 20 messages left")).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(page);
    await axe(page, "light");
  });
});
