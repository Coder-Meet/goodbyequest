import type { Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * The professor page (FRONTEND-MAP 2.9, PR-01 to PR-10; DESIGN-SPEC f, Professor) in the demo build,
 * on the desktop and on a 360px phone: Trevor Brown (both sources), Robert Garbary (13 reviews),
 * Armin Jamshidpey (no RateMyProfessors), Sylvie Lynne Davies (no reviews), the loading, not-found
 * and failed states, the keyboard and axe in both themes. e2e code has no DOM types, so page-side
 * code is text.
 */

// Review dates are the student's local day (PR-10): pinned so CI (UTC) prints what Waterloo does.
test.use({ timezoneId: "America/Toronto" });

const TREVOR = "/app/professors/7243";
const GARBARY = "/app/professors/6163";

const main = (page: Page) => page.getByRole("main");
const nameHeading = (page: Page, name: string) => main(page).getByRole("heading", { level: 1, name: `Professor ${name}`, exact: true });
const chapter = (page: Page, name: string) => main(page).getByRole("region", { name, exact: true });
const strip = (page: Page) => main(page).getByRole("navigation", { name: "On this page" });
const figures = (page: Page) => main(page).getByRole("list", { name: "Ratings at a glance" }).getByRole("listitem");
const reviews = (page: Page) => chapter(page, "Student reviews").getByRole("article");

/** Console lines a page that is told "not found" or "failed" is expected to print. */
const unexpected = (errors: readonly string[]) => errors.filter((error) => !/status of (404|500)/.test(error));

/** The path of the page the browser shows, without the demo's scenario parameter. */
const pathOf = (page: Page) => new URL(page.url()).pathname;
/** The address's fragment: the strip moves without one. */
const hashOf = (page: Page) => new URL(page.url()).hash;

/** Every professor request the page sends, as "GET /api/professors/7243". */
function professorRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/professors")) seen.push(`${request.method()} ${pathname}`);
  });
  return seen;
}

/** How far the page and the app's scrolling `<main>` overflow sideways. */
const sidewaysOverflow = (page: Page) =>
  page.evaluate<number[]>(
    `[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById("main-content"))]`,
  );

test.describe("a professor with both sources (PR-04 to PR-07)", () => {
  test("prints the header, both sources with their words, the courses and the reviews; axe passes in both themes", async ({ page, openDemo, consoleErrors }) => {
    await openDemo(TREVOR);
    await expect(nameHeading(page, "Trevor Brown")).toBeVisible();
    await expect(page).toHaveTitle("Trevor Brown · GoodbyeQuest");
    await expect(main(page)).toContainText("Computer Science · department from RateMyProfessors");
    await expect(main(page).getByRole("definition")).toHaveText(["CS 341, CS 499R, CS 798"]);
    // No Winter 2027 section names an instructor yet, so the page states nothing about teaching (ruling 13h).
    await expect(main(page)).not.toContainText("Teaching in");
    await expect(figures(page)).toHaveText(["4.3Liked on UW Flow21 ratings · out of 5", "4.4On RateMyProfessors7 ratings · out of 5"]);

    await expect(strip(page).getByRole("link")).toHaveText(["Ratings", "Courses 3", "Reviews 5"]);
    await expect(main(page).locator("section h2")).toHaveText(["Ratings", "Courses", "Student reviews"]);

    const ratings = chapter(page, "Ratings");
    await expect(ratings.getByRole("region", { name: "UW Flow 21 ratings" })).toContainText("Liked4.3Well liked");
    await expect(ratings.getByRole("region", { name: "UW Flow 21 ratings" })).toContainText("Clear4.5Clear");
    await expect(ratings.getByRole("region", { name: "UW Flow 21 ratings" })).toContainText("Engaging4.2Engaging");
    const rmp = ratings.getByRole("region", { name: "RateMyProfessors 7 ratings" });
    await expect(rmp).toContainText("Rating4.4Well rated");
    await expect(rmp.getByRole("img", { name: "Difficulty 4.0 out of 5, where higher is harder" })).toBeVisible();
    await expect(rmp).toContainText("On the hard side");
    await expect(rmp).toContainText("Take again86%would take it again");

    await expect(chapter(page, "Courses").getByRole("listitem")).toHaveCount(3);
    // The demo account's active plan (its newest schedule, Plan A) holds CS 341 LEC 001 and TUT 101.
    await expect(chapter(page, "Courses").getByRole("listitem").first()).toContainText("In Plan A · LEC 001, TUT 101");
    await expect(reviews(page)).toHaveCount(5);

    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("draws difficulty as a position, not as a 'more is better' bar (PR-06)", async ({ page, openDemo }) => {
    await openDemo(TREVOR);
    await expect(chapter(page, "Ratings").getByRole("img", { name: /^Difficulty/ })).toBeVisible();
    const [share, width] = await page.evaluate<number[]>(
      `(() => { const scale = document.querySelector('[aria-label^="Difficulty"]'); const box = scale.getBoundingClientRect(); const mark = scale.querySelector("i").getBoundingClientRect(); return [(mark.left + mark.width / 2 - box.left) / box.width, mark.width]; })()`,
    );
    // 4.0 of 5 sits four fifths along; the marker is a 4px tick, not a fill from the left.
    expect(share).toBeCloseTo(0.8, 2);
    expect(width).toBe(4);
  });

  test("opens a course from its row and from a review’s code (PR-07, PR-08)", async ({ page, openDemo }) => {
    await openDemo(TREVOR);
    await chapter(page, "Courses").getByRole("listitem").filter({ hasText: "CS 798" }).click({ position: { x: 300, y: 20 } });
    await expect(page).toHaveURL(/\/app\/courses\/CS%20798$/);

    await page.goBack();
    await reviews(page).first().getByRole("link", { name: "CS 341" }).click();
    await expect(page).toHaveURL(/\/app\/courses\/CS%20341$/);
  });
});

test.describe("reviews (PR-08 to PR-10)", () => {
  test("shows six, then all 13 on request, then six; liked in words, scores out of 4, real dates", async ({ page, openDemo, consoleErrors }) => {
    await openDemo(GARBARY);
    await expect(nameHeading(page, "Robert Garbary")).toBeVisible();
    await expect(reviews(page)).toHaveCount(6);
    await expect(chapter(page, "Student reviews")).toContainText("6 of 13 written · from UW Flow");

    // 2026-03-12 01:29:30.387956 is UTC without an offset: the evening of 11 March in Waterloo.
    await expect(reviews(page).first().locator("p").first()).toHaveText("CS 135Liked the courseClear 4/4Engaging 4/411 Mar 2026");
    await expect(reviews(page).nth(1).locator("p").first()).toHaveText("CS 135Didn’t like the courseClear 4/4Engaging 4/48 Jan 2026");

    // The toggle is found by its place, not its words, which change.
    const toggle = chapter(page, "Student reviews").getByRole("button");
    await expect(toggle).toHaveText("Show all 13 reviews");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(reviews(page)).toHaveCount(13);
    await expect(toggle).toHaveText("Show 6 reviews");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(reviews(page).nth(11).locator("p").first()).toHaveText("PMATH 336Liked the courseClear 4/4Engaging 4/46 Oct 2014");

    const text = (await chapter(page, "Student reviews").textContent()) ?? "";
    expect(text).not.toMatch(/\/5|Invalid Date|NaN|Liked: \d/);

    await toggle.click();
    await expect(reviews(page)).toHaveCount(6);
    expect(consoleErrors).toEqual([]);
  });
});

test.describe("sparse professors (map 5.10)", () => {
  test("shows UW Flow only, with a sentence, when RateMyProfessors has nothing; axe passes", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/professors/10461");
    await expect(nameHeading(page, "Armin Jamshidpey")).toBeVisible();
    await expect(figures(page)).toHaveText(["4.4Liked on UW Flow41 ratings · out of 5", "RateMyProfessorsNo ratings there yet."]);
    await expect(main(page)).not.toContainText("department from RateMyProfessors");
    await expect(chapter(page, "Ratings")).toContainText("One source: UW Flow, out of 5, from its reviews.");
    await expect(chapter(page, "Ratings")).toContainText("No ratings for Armin Jamshidpey there yet, so this page shows UW Flow only.");
    await expect(chapter(page, "Ratings").getByRole("region")).toHaveCount(1);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("leaves out the reviews chapter and its link when there are none", async ({ page, openDemo }) => {
    await openDemo("/app/professors/10595");
    await expect(nameHeading(page, "Sylvie Lynne Davies")).toBeVisible();
    await expect(strip(page).getByRole("link")).toHaveText(["Ratings", "Courses 1"]);
    await expect(main(page).locator("section h2")).toHaveText(["Ratings", "Courses"]);
  });
});

test.describe("loading, not found and failing (PR-01, PR-02)", () => {
  test.describe("on a slow connection", () => {
    test.use({ scenario: "slow" });

    test("says 'Loading professor…' under a usable head until the professor arrives", async ({ page, openDemo }) => {
      await openDemo(TREVOR);
      await expect(main(page).getByText("Loading professor…")).toBeVisible({ timeout: 15_000 });
      await expect(main(page).getByRole("link", { name: "Back" })).toBeVisible();
      await expect(nameHeading(page, "Trevor Brown")).toBeVisible({ timeout: 15_000 });
      await expect(main(page).getByText("Loading professor…")).toHaveCount(0);
    });
  });

  test("says a professor the server does not know is not found, with Go back and the course search; axe passes", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/professors/999999");
    await expect(main(page).getByRole("heading", { level: 1, name: "Professor not found." })).toBeVisible();
    await expect(page).toHaveTitle("Professor not found · GoodbyeQuest");
    await expect(main(page)).toContainText("There is no professor at this address. The link may be old, or the number in it may be wrong.");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    await main(page).getByRole("link", { name: "Search courses" }).click();
    await expect(page).toHaveURL(/\/app\/courses$/);
    expect(unexpected(consoleErrors)).toEqual([]);
  });

  test("says an id that is not a number is not found, without asking the server", async ({ page, openDemo }) => {
    const requests = professorRequests(page);
    await openDemo("/app/professors/abc");
    await expect(main(page).getByRole("heading", { level: 1, name: "Professor not found." })).toBeVisible();
    expect(requests).toEqual([]);
  });

  test.describe("when the server fails", () => {
    test.use({ scenario: "errors" });

    test("says what happened in our words, with Retry and Go back; axe passes", async ({ page, openDemo, consoleErrors }) => {
      const requests = professorRequests(page);
      await openDemo(TREVOR);
      await expect(main(page).getByRole("heading", { level: 1, name: "Couldn’t load this professor." })).toBeVisible();
      await expect(main(page).getByRole("alert")).toHaveText("Something went wrong on our side. Please try again.Retry");
      await expect(main(page).getByRole("button", { name: "Go back" })).toBeVisible();
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });

      // The app's own retries for a 500 have run by now; Retry asks again.
      const before = requests.length;
      expect(before).toBeGreaterThan(0);
      await main(page).getByRole("button", { name: "Retry" }).click();
      await expect.poll(() => requests.length).toBeGreaterThan(before);
      await expect(main(page).getByRole("heading", { level: 1, name: "Couldn’t load this professor." })).toBeVisible();
      expect(unexpected(consoleErrors)).toEqual([]);
    });
  });
});

test.describe("Back (PR-03)", () => {
  test("opens Courses when the page was opened straight from a link", async ({ page, openDemo }) => {
    await openDemo(TREVOR);
    const back = main(page).getByRole("link", { name: "Back" });
    await expect(back).toHaveAttribute("href", "/app/courses");
    await back.click();
    await expect(page).toHaveURL(/\/app\/courses$/);
  });

  test("adds no history entries from the strip, so Back still leaves the page", async ({ page, openDemo }) => {
    await openDemo(TREVOR);
    const entries = await page.evaluate<number>("history.length");
    await strip(page).getByRole("link", { name: "Reviews 5" }).click();
    await strip(page).getByRole("link", { name: "Ratings" }).click();
    expect([pathOf(page), hashOf(page)]).toEqual([TREVOR, ""]);
    expect(await page.evaluate<number>("history.length")).toBe(entries);

    await main(page).getByRole("link", { name: "Back" }).click();
    await expect(page).toHaveURL(/\/app\/courses$/);
  });
});

test.describe("the anchor strip follows the reader", () => {
  test("marks the chapter being read, and moves to one with focus on its heading", async ({ page, openDemo }) => {
    await openDemo(GARBARY);
    const link = (name: string) => strip(page).getByRole("link", { name });
    await expect(link("Ratings")).toHaveAttribute("aria-current", "location");

    await link("Reviews 13").click();
    await expect(chapter(page, "Student reviews").getByRole("heading", { level: 2 })).toBeFocused();
    await expect(chapter(page, "Student reviews").getByRole("heading", { level: 2 })).toBeInViewport();
    await expect(link("Reviews 13")).toHaveAttribute("aria-current", "location");
    await expect(link("Ratings")).not.toHaveAttribute("aria-current", /.*/);

    await link("Courses 3").click();
    await expect(link("Courses 3")).toHaveAttribute("aria-current", "location");
    expect([pathOf(page), hashOf(page)]).toEqual([GARBARY, ""]);
  });

  test("marks the last chapter at the end of the page, though it never reaches the line under the strip", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "On a 360px phone the last chapter, Courses, is too short to reach the line.");
    await openDemo("/app/professors/10595");
    const link = (name: string) => strip(page).getByRole("link", { name });
    await expect(link("Ratings")).toHaveAttribute("aria-current", "location");
    // The course row's plan line arrives with the schedules and makes the page taller without a
    // scroll; the end is only the end once it is there.
    await expect(page.locator("#taught li").first()).toContainText("In Plan A");

    await page.evaluate(`(() => { const main = document.getElementById("main-content"); main.scrollTop = main.scrollHeight; })()`);

    await expect(link("Courses 1")).toHaveAttribute("aria-current", "location");
    await expect(link("Ratings")).not.toHaveAttribute("aria-current", /.*/);
    // The rule is needed: the chapter's top is still below the strip, where the other rule would not mark it.
    const [chapterTop, stripBottom] = await page.evaluate<number[]>(
      `[document.getElementById("taught").getBoundingClientRect().top, document.querySelector("nav[aria-label='On this page']").getBoundingClientRect().bottom]`,
    );
    expect(chapterTop).toBeGreaterThan((stripBottom ?? 0) + 16);
  });
});

test.describe("keyboard and phone (G-21, G-23)", () => {
  test("reaches every link of the page in reading order, each with a visible focus ring", async ({ page, openDemo }) => {
    await openDemo(TREVOR);
    // The course rows' plan line arrives with the schedules and redraws the rows, which can take the
    // focus with it under load; tab once the page has settled.
    await expect(chapter(page, "Courses").getByRole("listitem").first()).toContainText("In Plan A");
    const back = main(page).getByRole("link", { name: "Back" });
    // Arrive by keyboard, so the browser draws the focus ring as it would for a student tabbing.
    await back.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(back).toBeFocused();
    await expect(back).toHaveCSS("outline-style", "solid");

    const reached: string[] = [];
    for (let step = 0; step < 11; step += 1) {
      await page.keyboard.press("Tab");
      const focused = page.locator(":focus");
      // A course row's link draws its ring round the whole row.
      const ring = await page.evaluate<string[]>(
        `[getComputedStyle(document.activeElement).outlineStyle, getComputedStyle(document.activeElement, "::after").outlineStyle]`,
      );
      expect(ring, `the ring on ${(await focused.textContent()) ?? ""}`).toContain("solid");
      reached.push((await focused.textContent())?.trim() ?? "");
    }
    expect(reached).toEqual(["Ratings", "Courses 3", "Reviews 5", "CS 341", "CS 499R", "CS 798", "CS 341", "CS 341", "CS 341", "CS 341", "CS 341"]);

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/courses\/CS%20341$/);
  });

  test("moves to a chapter from the strip with the keyboard", async ({ page, openDemo }) => {
    await openDemo(TREVOR);
    await strip(page).getByRole("link", { name: "Courses 3" }).focus();
    await page.keyboard.press("Enter");
    await expect(chapter(page, "Courses").getByRole("heading", { level: 2 })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(chapter(page, "Courses").getByRole("link", { name: "CS 341" })).toBeFocused();
  });

  test("fits a 360px phone with no sideways scroll and 44px controls", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The phone project is 360px wide.");
    await openDemo(GARBARY);
    await expect(nameHeading(page, "Robert Garbary")).toBeVisible();
    await chapter(page, "Student reviews").getByRole("button", { name: "Show all 13 reviews" }).click();
    expect(await sidewaysOverflow(page)).toEqual([0, 0]);

    const targets: [string, Locator][] = [
      ["Back", main(page).getByRole("link", { name: "Back" })],
      ...(await strip(page).getByRole("link").all()).map((link): [string, Locator] => ["strip link", link]),
      ...(await chapter(page, "Courses").getByRole("listitem").all()).map((row): [string, Locator] => ["course row", row]),
      ["Show 6 reviews", chapter(page, "Student reviews").getByRole("button")],
    ];
    for (const [name, target] of targets) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0, `${name} is ${box?.height ?? 0}px tall`).toBeGreaterThanOrEqual(44);
    }

    // A review's course code is a short text link whose target reaches past its box: a tap 21px
    // above or below its middle (a 42px band) still lands on it.
    await expect(reviews(page).getByRole("link")).toHaveCount(13);
    for (let index = 0; index < 13; index += 1) {
      const landing = await page.evaluate<boolean[]>(`(() => {
        const link = document.querySelectorAll("main article a")[${index}];
        link.scrollIntoView({ block: "center" });
        const { left, width, top, height } = link.getBoundingClientRect();
        const x = left + width / 2, y = top + height / 2;
        return [y - 21, y + 21].map((at) => link.contains(document.elementFromPoint(x, at)));
      })()`);
      expect(landing, `a tap above and below review ${index + 1}'s course`).toEqual([true, true]);
    }

    // The figures come before the facts on a phone, as drawn.
    const [figuresTop, factsTop] = await page.evaluate<number[]>(
      `[document.querySelector('[aria-label="Ratings at a glance"]').getBoundingClientRect().top, document.querySelector("main dl").getBoundingClientRect().top]`,
    );
    expect(figuresTop).toBeLessThan(factsTop ?? 0);
  });

  test("keeps a course row’s plan inside the row on a 360px phone, wrapping it if it must", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The phone project is 360px wide.");
    await openDemo(TREVOR);
    const row = chapter(page, "Courses").getByRole("listitem").first();
    await expect(row).toContainText("In Plan A · LEC 001, TUT 101");
    // Where the plan's words end, not where its cell does: words that do not wrap run out of the cell.
    const [planRight, rowInnerRight] = await page.evaluate<number[]>(`(() => {
      const row = document.querySelector("#taught li");
      const words = document.createRange();
      words.selectNodeContents(row.querySelector(".pf-crow__plan"));
      return [words.getBoundingClientRect().right, row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight)];
    })()`);
    expect(planRight).toBeLessThanOrEqual(rowInnerRight ?? 0);
  });

  test("fits a 360px phone when not found", async ({ page, openDemo }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The phone project is 360px wide.");
    await openDemo("/app/professors/999999");
    await expect(main(page).getByRole("heading", { level: 1, name: "Professor not found." })).toBeVisible();
    expect(await sidewaysOverflow(page)).toEqual([0, 0]);
  });
});

test.describe("offline (G-26)", () => {
  test("keeps the anchor strip under the offline strip, so its links stay in sight, and jumps below both", async ({ page, context, openDemo }) => {
    await openDemo(TREVOR);
    await expect(nameHeading(page, "Trevor Brown")).toBeVisible();
    await context.setOffline(true);
    await expect(main(page).getByRole("status").filter({ hasText: /^You’re offline\./ })).toBeVisible();
    await page.evaluate(`document.getElementById("main-content").scrollTop = 900`);

    // What a finger or a pointer meets at the middle of each strip link is the link itself.
    const linksOnTop = () =>
      page.evaluate<boolean>(`[...document.querySelectorAll("nav[aria-label='On this page'] a")].every((link) => {
        const box = link.getBoundingClientRect();
        const found = document.elementFromPoint(Math.min(box.x + box.width / 2, innerWidth - 1), box.y + box.height / 2);
        return found !== null && link.contains(found);
      })`);
    await expect.poll(linksOnTop).toBe(true);

    await strip(page).getByRole("link", { name: "Reviews 5" }).click();
    await expect(strip(page).getByRole("link", { name: "Reviews 5" })).toHaveAttribute("aria-current", "location");
    const [headingTop, stripBottom] = await page.evaluate<number[]>(
      `[document.getElementById("reviews-heading").getBoundingClientRect().top, document.querySelector("nav[aria-label='On this page']").getBoundingClientRect().bottom]`,
    );
    expect(headingTop).toBeGreaterThanOrEqual((stripBottom ?? Number.NaN) - 1);
    await context.setOffline(false);
  });
});
