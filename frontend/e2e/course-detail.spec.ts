import type { Locator, Page } from "@playwright/test";
import { createSchedule, goInApp } from "./support/app";
import { expectNoAxeViolations } from "./support/axe";
import { FIT_WIDTHS, isTruncated, LONG_NAMES, overflowProblems } from "./support/fit";
import { expect, test } from "./support/fixtures";

/**
 * The course page (map 2.8, CD-01 to CD-27; DESIGN-SPEC f Course, m.4, m.7) in the demo build, on a
 * desktop and a 360px phone: what it shows for a course, a course not offered in the term, a code
 * that names nothing and a failed request; the back control, moving between courses, the term
 * switch, live seats and their refresh, the keyboard, the phone's width and axe in both themes.
 */

const CS_341 = "/app/courses/CS%20341";

const main = (page: Page) => page.getByRole("main");
const chapter = (page: Page, name: string | RegExp) => main(page).getByRole("region", { name });
const sectionRows = (page: Page) => page.getByRole("table", { name: "CS 341 sections" }).locator("[data-class-number]");
/** Whichever of the two seat controls the width shows: "Refresh seats" in the page head, "Refresh" in the sections head on phones. */
const refreshSeats = (page: Page) => main(page).getByRole("button", { name: /^Refresh( seats)?$/ });
const seatsAge = (page: Page) => main(page).getByRole("status").filter({ hasText: /seats/i });
const backToCourses = (page: Page) => main(page).getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Courses" });

const WIDE_ONLY = "A wide-screen check: the phone project has its own.";
const PHONE_ONLY = "A phone check: the phone project is 360px wide.";

/** Waits until the course's data is on screen: its UW Flow link is the one thing every course shows. */
async function loaded(page: Page, code: string): Promise<Locator> {
  const link = page.getByRole("link", { name: `${code} on UW Flow (opens in a new tab)` });
  // Long enough for the slow scenario, whose answers each take up to 5 seconds.
  await expect(link).toBeVisible({ timeout: 15_000 });
  return link;
}

/** The parts of a DOM element the target probe uses: the e2e project has no DOM types. */
interface ProbedElement {
  scrollIntoView(options: { block: "center" }): void;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  contains(other: unknown): boolean;
  ownerDocument: { elementFromPoint(x: number, y: number): unknown };
}

/**
 * How tall a control is to a finger: the run of points straight above and below its centre that
 * land on it. Unlike its box, this counts an invisible hit extension (the quiet button's).
 */
function targetHeight(element: ProbedElement): number {
  element.scrollIntoView({ block: "center" });
  const { left, width, top, height } = element.getBoundingClientRect();
  const x = left + width / 2;
  const centre = top + height / 2;
  const lands = (y: number) => {
    const hit = element.ownerDocument.elementFromPoint(x, y);
    return hit !== null && element.contains(hit);
  };
  let above = 0;
  while (above < 40 && lands(centre - above - 1)) above += 1;
  let below = 0;
  while (below < 40 && lands(centre + below + 1)) below += 1;
  return above + below + 1;
}

/** Every control given has a 44px target (G-23; DESIGN-SPEC j). */
async function expectTouchTargets(controls: readonly Locator[]) {
  for (const control of controls) {
    expect(await control.evaluate(targetHeight), (await control.textContent()) ?? "a control").toBeGreaterThanOrEqual(44);
  }
}

/** Console lines a scenario that answers with errors is expected to print. */
const unexpected = (errors: readonly string[]) => errors.filter((error) => !/status of (404|500)/.test(error));

test.describe("a course with sections", () => {
  test("shows the header, the description and every chapter the course has, with no console errors; axe passes in both themes (CD-06 to CD-09, CD-11, CD-13, CD-19 to CD-24)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openDemo(CS_341);
    const uwFlow = await loaded(page, "CS 341");
    await expect(page.getByRole("heading", { level: 1, name: "CS 341 Algorithms" })).toBeVisible();
    await expect(page).toHaveTitle("CS 341 Algorithms · GoodbyeQuest");

    // The header's facts (CD-06), and its one link out (CD-08, CD-09).
    const facts = page.getByRole("heading", { level: 1 }).locator("xpath=..").getByRole("definition");
    await expect(facts).toHaveText(["Applied Science", "737 on UW Flow", "4 lectures, 4 tutorials, 1 test", "LEC 001, TUT 101"]);
    await expect(uwFlow).toHaveAttribute("href", "https://uwflow.com/course/cs341");
    await expect(uwFlow).toHaveAttribute("target", "_blank");
    await expect(uwFlow).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.getByRole("link", { name: /calendar/i })).toHaveCount(0);

    // The chapters, in order, each with what the course has (CD-11, CD-13, CD-19, CD-21, CD-24).
    await expect(main(page).locator("section h2")).toHaveText(["9 sections", "Requirements", "Ratings", "Professors", "Student reviews", "More CS courses"]);
    await expect(chapter(page, "Requirements").getByRole("term")).toHaveText(["Prerequisites", "Antirequisites"]);
    await expect(chapter(page, "Ratings")).toContainText("Liked4.3Well liked");
    await expect(chapter(page, "Ratings")).not.toContainText("Usefulness");
    await expect(chapter(page, "Professors").getByRole("link", { name: "Trevor Brown" })).toHaveAttribute("href", "/app/professors/7243");
    await expect(chapter(page, "Professors")).not.toContainText("Unknown");
    await expect(chapter(page, "Student reviews").getByRole("article")).toHaveCount(6);
    await expect(chapter(page, "Student reviews")).toContainText("Easy 2/4");
    await expect(chapter(page, "Student reviews")).not.toContainText("/5");
    await expect(chapter(page, "More CS courses")).toContainText("The first eight in the CS subject, not a recommendation.");

    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("shows four sections until asked for all, one row per class number, and all reviews on request (CD-12, CD-21, CD-27)", async ({ page, openDemo }) => {
    await openDemo(CS_341);
    await loaded(page, "CS 341");
    await expect(sectionRows(page)).toHaveCount(4);
    await page.getByRole("button", { name: "Show all 9" }).click();
    await expect(sectionRows(page)).toHaveCount(9);
    const classNumbers = await Promise.all((await sectionRows(page).all()).map((row) => row.getAttribute("data-class-number")));
    expect(new Set(classNumbers).size).toBe(9);
    await expect(sectionRows(page).first()).toContainText("LEC 001");
    await page.getByRole("button", { name: "Show 4" }).click();
    await expect(sectionRows(page)).toHaveCount(4);

    await chapter(page, "Student reviews").getByRole("button", { name: "Show all 20 reviews" }).click();
    await expect(chapter(page, "Student reviews").getByRole("article")).toHaveCount(20);
  });

  test("puts live seats in place with their time, and refreshes them on request (CD-14 to CD-16)", async ({ page, openDemo }) => {
    await openDemo(CS_341);
    await loaded(page, "CS 341");
    await expect(seatsAge(page)).toHaveText(/^Seats updated \d{2}:\d{2}$/);
    await expect(sectionRows(page).first()).toContainText("73/81");
    await expect(sectionRows(page).first()).toContainText("Nearly full");

    await refreshSeats(page).click();
    await expect(seatsAge(page)).toHaveText(/^Seats updated \d{2}:\d{2}$/);
    await expect(refreshSeats(page)).toBeEnabled();
  });

  test("works for a code written in lower case (CD-25)", async ({ page, openDemo }) => {
    await openDemo("/app/courses/cs%20341");
    await loaded(page, "CS 341");
    await expect(page.getByRole("heading", { level: 1, name: "CS 341 Algorithms" })).toBeVisible();
    await expect(sectionRows(page)).toHaveCount(4);
  });

  test("lights a section’s hours in the header’s field when it is pointed at", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, WIDE_ONLY);
    await openDemo(CS_341);
    await loaded(page, "CS 341");
    const lit = page.locator('.cd-field rect[data-tone="full"]');
    await sectionRows(page).nth(2).hover();
    await expect(lit).toHaveCount(6);
    await expect(page.locator('.cd-field rect[data-tone="faint"]').first()).toBeAttached();
  });
});

test.describe("states", () => {
  test("keeps the head and its way back while the course loads (CD-02)", async ({ page, openDemo }) => {
    await openDemo(CS_341, { scenario: "slow" });
    await expect(page.getByText("Loading CS 341…")).toBeVisible({ timeout: 15_000 });
    await expect(backToCourses(page)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "CS 341" })).toBeVisible();
    await loaded(page, "CS 341");
  });

  test("says a course is not offered in the term, by its label, with what the course still has; axe passes in both themes (CD-10)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openDemo("/app/courses/ECON%20424");
    await loaded(page, "ECON 424");
    const banner = chapter(page, "Not offered in Winter 2027");
    await expect(banner).toContainText("UW hasn’t posted any ECON 424 sections for Winter 2027");
    await expect(banner.getByRole("link", { name: "Ask when it last ran" })).toBeVisible();
    await expect(page.getByRole("table", { name: /sections/ })).toHaveCount(0);
    await expect(refreshSeats(page)).toHaveCount(0);
    await expect(main(page)).not.toContainText("1271");
    // In none of the student's schedules, so the header is plain and names no plan (DESIGN-SPEC m.4).
    const heading = page.getByRole("heading", { level: 1, name: "ECON 424 Machine Learning in Economics" });
    await expect(heading.locator("xpath=ancestor::*[@data-coloured]")).toHaveCount(0);
    await expect(heading.locator("xpath=..").getByRole("term")).toHaveText(["Breadth", "Reviews", "Winter 2027"]);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("says there is no such course, also for a malformed address, and goes back to Courses; axe passes (CD-03, CD-26)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openDemo("/app/courses/100%25");
    await expect(page.getByRole("heading", { level: 1, name: "Course not found." })).toBeVisible();
    await expect(main(page)).toContainText("There is no course called 100% in UW’s catalogue.");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await page.getByRole("link", { name: "Back to courses" }).click();
    await expect(page).toHaveURL(/\/app\/courses$/);
    expect(unexpected(consoleErrors)).toEqual([]);
  });

  test("says what failed and when, with Retry and the way back; axe passes (CD-04)", async ({ page, openDemo, consoleErrors }) => {
    await openDemo(CS_341, { scenario: "errors" });
    await expect(page.getByRole("heading", { level: 1, name: "Couldn’t load CS 341." })).toBeVisible();
    const alert = main(page).getByRole("alert");
    await expect(alert).toContainText(/^The server had a problem at \d{2}:\d{2}\. Your schedules and watchlist are not affected\./);
    await expect(alert).not.toContainText(/Internal Server Error|500/);
    await expect(main(page).getByRole("link", { name: "Back to courses" })).toBeVisible();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    const asked = page.waitForRequest((request) => request.url().includes("/api/courses/CS%20341/detail"));
    await alert.getByRole("button", { name: "Retry" }).click();
    await asked;
    await expect(main(page).getByRole("alert")).toContainText("The server had a problem");
    expect(unexpected(consoleErrors)).toEqual([]);
  });
});

test.describe("moving around", () => {
  test("opens the explorer from a course opened straight from a link, also after moving on to another course (CD-05)", async ({ page, openDemo }) => {
    await openDemo(CS_341);
    await loaded(page, "CS 341");
    await chapter(page, "More CS courses").getByRole("link", { name: "CS 115" }).click();
    await loaded(page, "CS 115");
    await backToCourses(page).click();
    await expect(page).toHaveURL(/\/app\/courses$/);
  });

  test("opens another course from More CS courses at its top, with its lists collapsed (CD-17, CD-23)", async ({ page, openDemo }) => {
    await openDemo(CS_341);
    await loaded(page, "CS 341");
    await page.getByRole("button", { name: "Show all 9" }).click();
    await chapter(page, "More CS courses").getByRole("link", { name: "CS 115" }).click();
    await expect(page).toHaveURL(/\/app\/courses\/CS%20115$/);
    await loaded(page, "CS 115");
    await expect(page.getByRole("heading", { level: 1, name: /^CS 115/ })).toBeInViewport();

    await goInApp(page, "/app/courses/MATH%20135");
    await loaded(page, "MATH 135");
    await expect(page.getByRole("button", { name: /^Show all \d+$/ })).toHaveAttribute("aria-expanded", "false");
  });

  test("ends on the last course asked for when two are opened quickly (CD-18)", async ({ page, openDemo }) => {
    await openDemo(CS_341, { scenario: "slow" });
    await loaded(page, "CS 341");
    await goInApp(page, "/app/courses/CS%20479");
    await goInApp(page, "/app/courses/MATH%20135");
    await loaded(page, "MATH 135");
    await expect(page.getByRole("heading", { level: 1, name: /^MATH 135/ })).toBeVisible();
    await expect(page).toHaveURL(/MATH%20135$/);
    // CS 479's answer has come back by now in the slow scenario; the page stays MATH 135's.
    await page.waitForTimeout(5_500);
    await expect(page.getByRole("heading", { level: 1, name: /^MATH 135/ })).toBeVisible();
  });

  test("asks for the course again when the student switches term (CD-01)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, WIDE_ONLY);
    await openDemo("/app/courses/CS%20135");
    await loaded(page, "CS 135");
    const asked = page.waitForRequest((request) => request.url().includes("/api/courses/CS%20135/detail?term=1275"));
    await page.getByRole("button", { name: "Term Winter 2027" }).click();
    await page.getByRole("menuitemradio", { name: /Spring 2027/ }).click();
    await asked;
    await expect(page.getByRole("heading", { level: 1 }).locator("xpath=..").getByRole("term").filter({ hasText: "Spring 2027" })).toBeVisible();
    await expect(page.getByRole("table", { name: "CS 135 sections" })).toBeVisible();
  });
});

test.describe("keyboard and phones", () => {
  test("reaches the way back, the anchors and the lists by keyboard, and an anchor moves to its chapter (G-21)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, WIDE_ONLY);
    await openDemo(CS_341);
    await loaded(page, "CS 341");
    // In reading order: the way back, Refresh, the link out, then the anchors.
    await backToCourses(page).focus();
    await expect(backToCourses(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(refreshSeats(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "CS 341 on UW Flow (opens in a new tab)" })).toBeFocused();
    await page.keyboard.press("Tab");
    const strip = page.getByRole("navigation", { name: "On this page" });
    await expect(strip.getByRole("link", { name: "Sections 9" })).toBeFocused();

    const reviews = strip.getByRole("link", { name: "Reviews 20" });
    await reviews.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: "Student reviews" })).toBeFocused();
    await expect(page.getByRole("heading", { level: 2, name: "Student reviews" })).toBeInViewport();
    await expect(reviews).toHaveAttribute("aria-current", "location");
    await expect(page).toHaveURL(/CS%20341\?scenario=default$/);

    const showAll = page.getByRole("button", { name: "Show all 9" });
    await showAll.focus();
    await page.keyboard.press("Enter");
    await expect(sectionRows(page)).toHaveCount(9);

    // The last chapter cannot reach the reading band; at the end of the page it is the one marked.
    const more = strip.getByRole("link", { name: "More CS courses 8" });
    await more.click();
    await expect(page.getByRole("heading", { level: 2, name: "More CS courses" })).toBeFocused();
    await expect(more).toHaveAttribute("aria-current", "location");
    await expect(strip.locator("[aria-current]")).toHaveCount(1);
  });

  test("fits a 360px phone with no sideways scroll, with 44px controls and the seats' age in the sections head (G-23)", async ({ page, openDemo, isMobile }) => {
    test.skip(!isMobile, PHONE_ONLY);
    for (const path of [CS_341, "/app/courses/ECON%20424"]) {
      await openDemo(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(main(page).getByRole("navigation", { name: "On this page" })).toBeVisible();
      const overflow = await page.evaluate(
        `[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById("main-content"))]`,
      );
      expect(overflow, path).toEqual([0, 0]);
    }

    await openDemo(CS_341);
    await loaded(page, "CS 341");
    await expect(chapter(page, "9 sections").getByRole("button", { name: "Refresh" })).toBeVisible();
    await expect(chapter(page, "9 sections").getByRole("status")).toHaveText(/^Seats updated \d{2}:\d{2}$/);
    await expectTouchTargets([
      backToCourses(page),
      refreshSeats(page),
      page.getByRole("link", { name: "CS 341 on UW Flow (opens in a new tab)" }),
      page.getByRole("navigation", { name: "On this page" }).getByRole("link").first(),
      // Each row's code link is stretched over the whole row.
      ...(await chapter(page, "More CS courses").getByRole("link").all()),
    ]);
  });

  test("gives the not-found and failed states' own controls 44px targets on a phone (G-23)", async ({ page, openDemo, isMobile }) => {
    test.skip(!isMobile, PHONE_ONLY);
    await openDemo("/app/courses/FAKE%20999");
    await expect(page.getByRole("heading", { level: 1, name: "Course not found." })).toBeVisible();
    await expectTouchTargets([backToCourses(page), main(page).getByRole("link", { name: "Back to courses" }), main(page).getByRole("link", { name: "Ask the advisor" })]);

    await openDemo(CS_341, { scenario: "errors" });
    await expect(page.getByRole("heading", { level: 1, name: "Couldn’t load CS 341." })).toBeVisible();
    await expectTouchTargets([backToCourses(page), main(page).getByRole("button", { name: "Retry" }), main(page).getByRole("link", { name: "Back to courses" })]);
  });
});

test.describe("a long schedule name (ruling B)", () => {
  for (const [kind, name] of Object.entries(LONG_NAMES)) {
    test(`adds a section to the ${kind} ${name.length}-character schedule with the whole name in the dialog and in the row, at 1280, 390 and 360px (AS-03, CD-12)`, async ({ page, openDemo, isMobile }) => {
      test.skip(isMobile, WIDE_ONLY);
      await openDemo("/app/schedule?schedule=412");
      // The new schedule is the newest, so it is the plan the course page checks against.
      await createSchedule(page, name);
      await goInApp(page, CS_341);
      await loaded(page, "CS 341");
      const row = sectionRows(page).first();
      await row.getByRole("button", { name: /^Add CS 341 \w+ \d+ to a schedule$/ }).click();
      const dialog = page.getByRole("dialog", { name: /^Add CS 341 \w+ \d+ to which schedule\?$/ });
      const add = dialog.getByRole("button", { name: `Add to ${name}` });
      await expect(add).toBeVisible();
      for (const width of FIT_WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        // Every word inside the dialog, the action's label wrapped inside its button, never cut short.
        expect(await dialog.evaluate(overflowProblems), `at ${width}px`).toEqual([]);
        await expect(dialog.getByRole("radio", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })).toBeVisible();
      }
      await add.click();
      await expect(dialog).toBeHidden();

      // One line, ending in an ellipsis, with the whole name in its tooltip and in Remove's name (it took
      // four lines in the release rehearsal of 2026-11-27).
      const label = row.getByText(`In ${name}`, { exact: true });
      await expect(label.locator("..")).toHaveAttribute("title", `In ${name}`);
      await expect(row.getByRole("button", { name: new RegExp(`^Remove CS 341 \\w+ \\d+ from ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) })).toBeVisible();
      // The header names the plan too: its fact on one line ending in an ellipsis, the caption under the
      // meeting field wrapped inside its 240px (both ran past the screen's edge in the rehearsal rerun).
      const hero = page.locator(".cd-hero");
      const planFact = hero.getByTitle(`In ${name}`, { exact: true });
      await expect(planFact).toHaveText(`In ${name}`);
      for (const width of FIT_WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await expect(label).toBeVisible();
        expect((await label.boundingBox())?.height ?? 0, `the row’s plan label is one line at ${width}px`).toBeLessThanOrEqual(20);
        expect(await row.evaluate(overflowProblems, { allowTruncation: true, checkScroll: false }), `the row at ${width}px`).toEqual([]);
        expect(await hero.evaluate(overflowProblems, { allowTruncation: true }), `the header at ${width}px`).toEqual([]);
        expect(await hero.locator("figcaption").evaluate(isTruncated), `the header’s caption is whole at ${width}px`).toBe(false);
        expect((await planFact.boundingBox())?.height ?? 0, `the header’s plan fact is one line at ${width}px`).toBeLessThanOrEqual(20);
        expect(await page.evaluate("document.documentElement.scrollWidth - window.innerWidth"), `the page at ${width}px`).toBe(0);
      }
      // The narrowest desktop layout, where the facts' column (about 390px beside the meeting field) is
      // narrower than the plan's fact: it ends in its ellipsis there too, never reaching into the field.
      await page.setViewportSize({ width: 768, height: 800 });
      expect(await hero.locator(".cd-facts").evaluate(overflowProblems, { allowTruncation: true }), "the header’s facts at 768px").toEqual([]);
      expect(await hero.evaluate(overflowProblems, { allowTruncation: true }), "the header at 768px").toEqual([]);
    });
  }
});
