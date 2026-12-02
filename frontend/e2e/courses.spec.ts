import type { Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * The course explorer (map 2.6, CO-01 to CO-37) in the demo build: the first search, typing, the
 * filters and sort in the address, paging, every state of the list and of a course row, adding and
 * watching, coming back from a course, the keyboard, a 360px phone and axe in both themes. The
 * races (CO-03, CO-14) and the paging failure (CO-15) need answers held back or failed one by one,
 * which the demo's scenarios cannot do; they are covered in src/features/courses/*.test.tsx.
 */

const COURSES = "/app/courses";
const onDesktop = () => test.skip(({ isMobile }) => isMobile, "A wide-screen check: the phone project has its own.");
const onPhone = () => test.skip(({ isMobile }) => !isMobile, "A phone check.");

/** A course's row, by its code. */
const row = (page: Page, code: string) => page.getByRole("article", { name: new RegExp(`^${code} `) });
const searchBox = (page: Page) => page.getByRole("searchbox", { name: "Search courses" });
const choice = (page: Page, group: string, option: string) => page.getByRole("radiogroup", { name: group }).getByRole("radio", { name: option, exact: true });
/** The toolbar's count ("166 courses · no filters"); the phone's has no filter part. */
const count = (page: Page) => page.getByRole("main").getByRole("status").filter({ hasText: /^(–|[\d,]+) courses?/ });
const sectionRows = (scope: Locator) => scope.locator("[data-class-number]");

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`${locator.toString()} is not on screen.`);
  return box;
}

/** The query string of every course search the page sends from now on; the rail's one-row count is not the list's. */
function recordSearches(page: Page): URLSearchParams[] {
  const searches: URLSearchParams[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/courses/search" && url.searchParams.get("limit") !== "1") searches.push(url.searchParams);
  });
  return searches;
}

/** How far the shell's scroller is scrolled, and how much wider than the screen anything is. */
const MAIN_SCROLL = `document.getElementById("main-content").scrollTop`;
const scrollMainTo = (top: number) => `document.getElementById("main-content").scrollTo({ top: ${top} })`;
const TO_THE_END = scrollMainTo(1e7);
/** How many rows inside the shell's view are still loading their sections. */
const LOADING_IN_VIEW = `(() => { const view = document.getElementById("main-content").getBoundingClientRect(); return [...document.querySelectorAll("article")].filter((row) => { const box = row.getBoundingClientRect(); return box.bottom > view.top && box.top < view.bottom && row.textContent.includes("Loading sections"); }).length; })()`;
/**
 * Scrolls the shell's view so the end of the list sits 500px below its bottom edge: out of sight, but
 * inside the 800px look-ahead. Rows growing as their sections load only push the end further down.
 */
const END_500_BELOW = `(() => { const main = document.getElementById("main-content"); const list = document.querySelector('section[aria-label="Courses"]'); main.scrollTop += list.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom - 500; return list.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom; })()`;
/** The place in the results of the row holding keyboard focus; 0 when focus is outside the rows. */
const FOCUSED_ROW = `Number(document.activeElement.closest("article")?.getAttribute("aria-posinset") ?? 0)`;
/** Resolves once the browser has drawn two more frames: its intersection observers have looked again. */
const NEXT_FRAMES = "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))";
/**
 * Focuses the heading link of the middle or the last row drawn and returns that row's course and
 * place, in one step. Found and then looked up again by its code, the row could be gone in between:
 * the windowed list redraws as rows load their sections and grow. Once focused, it stays drawn.
 */
const focusDrawnRow = (which: "middle" | "last") =>
  `(() => { const rows = [...document.querySelectorAll("article[data-course-id]")]; const target = rows[${which === "middle" ? "Math.floor(rows.length / 2)" : "rows.length - 1"}]; target.querySelector("h2 a").focus(); return { code: target.dataset.courseId, position: Number(target.getAttribute("aria-posinset")) }; })()`;
/** How much of CS 341's summary words ("4 of 4 lectures") its ellipsis hides. */
const CS341_WORDS_CUT = `(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)([...document.querySelectorAll('article[data-course-id="CS 341"] span')].find((span) => span.textContent === "4 of 4 lectures"))`;
const OVERFLOW = `[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById("main-content"))]`;

test.describe("the first search and typing", () => {
  test("opens on the catalogue most reviewed first, as the prototype does, with one search for the term, then searches 400 ms after typing; axe passes in both themes (CO-01, CO-02, CO-11, CO-12)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    const searches = recordSearches(page);
    await openDemo(COURSES);
    await expect(row(page, "CS 115")).toBeVisible();
    await expect(page.getByRole("article").first()).toHaveAttribute("data-course-id", "CS 115");
    await expect(page.getByRole("combobox", { name: "Sort" }).first()).toHaveText(/Most reviewed/);
    await expect(count(page)).toHaveText(/^166 courses/);
    expect(searches.map((params) => Object.fromEntries(params))).toEqual([{ sort_by: "reviews", term: "1271", limit: "30", offset: "0" }]);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await searchBox(page).fill("cs135");
    await expect(row(page, "CS 135")).toBeVisible();
    await expect(count(page)).toHaveText(/^1 course\b/);
    await expect(page.getByRole("article")).toHaveCount(1);
    expect(searches.map((params) => params.get("q"))).toEqual([null, "cs135"]);
    await expect(page).toHaveURL(/\/app\/courses\?(.*&)?q=cs135/);
    expect(consoleErrors).toEqual([]);
  });

  test("puts the cursor in the search with / (G-21)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "Phones have no keyboard shortcut.");
    await openDemo(COURSES);
    await expect(row(page, "CS 115")).toBeVisible();
    await page.keyboard.press("/");
    await expect(searchBox(page)).toBeFocused();
    await expect(searchBox(page)).toHaveValue("");
  });
});

test.describe("filters and sort on wider screens", () => {
  onDesktop();

  test("search at once, live in the address, count what is on, and clear all but the text (CO-05 to CO-10, CO-19)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?q=cs`);
    await expect(count(page)).toHaveText(/courses · no filters$/);
    await choice(page, "Level", "300+").click();
    await choice(page, "Minimum rating", "4.0+").click();
    await choice(page, "Applies to", "Easy").click();
    await expect(count(page)).toHaveText(/· 3 filters$/);
    await page.getByRole("combobox", { name: "Sort" }).click();
    // Most reviewed is the default (CO-01), so another sort is what goes into the address.
    await page.getByRole("option", { name: "A to Z" }).click();
    await expect(page).toHaveURL(/\?(.*&)?q=cs&level=300&min=4&metric=easy&sort=alpha$/);
    // The sort is not a filter (CO-07).
    await expect(count(page)).toHaveText(/· 3 filters$/);

    await choice(page, "Minimum rating", "Any").click();
    await expect(page.getByRole("radiogroup", { name: "Applies to" })).toHaveCount(0);
    await expect(count(page)).toHaveText(/· 1 filter$/);
    await page.getByRole("button", { name: "Clear all filters" }).click();
    await expect(page).toHaveURL(/\/app\/courses\?(.*&)?q=cs$/);
    await expect(searchBox(page)).toHaveValue("cs");
    await expect(count(page)).toHaveText(/courses · no filters$/);
    await expect(page.getByRole("button", { name: "Clear all filters" })).toHaveCount(0);
  });

  test("reproduce a copied address (CO-19)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?breadth=Pure+Science&level=100&sort=code&offered=1`);
    await expect(choice(page, "Breadth", "Pure Science")).toHaveAttribute("aria-checked", "true");
    await expect(choice(page, "Level", "100+")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("checkbox", { name: "Offered this term" })).toBeChecked();
    await expect(page.getByRole("combobox", { name: "Sort" })).toHaveText("Course code");
    await expect(row(page, "MATH 135")).toBeVisible();
    await expect(count(page)).toHaveText(/· 3 filters$/);
  });

});

test.describe("filters on a phone", () => {
  onPhone();

  test("live in a sheet behind a button that counts them; the sort stays outside (CO-04, CO-07)", async ({ page, openDemo }) => {
    await openDemo(COURSES);
    await expect(row(page, "CS 115")).toBeVisible();
    await page.getByRole("button", { name: "Filters · none" }).click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Clear all" })).toBeDisabled();
    await sheet.getByRole("radio", { name: "Applied Science" }).click();
    await sheet.getByText("Offered this term").click();
    await expect(sheet.getByRole("checkbox", { name: "Offered this term" })).toBeChecked();
    const show = sheet.getByRole("button", { name: /^Show \d+ courses?$/ });
    await expect(show).not.toHaveText("Show 166 courses");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await show.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("button", { name: "Filters · 2" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Sort" })).toBeVisible();
  });
});

test.describe("a course row", () => {
  test("loads its sections in view, sums up the lectures, shows two rows and all of them on request (CO-24, CO-28, CO-29, CO-32)", async ({ page, openDemo, consoleErrors }) => {
    await openDemo(`${COURSES}?q=CS+341`);
    const cs341 = row(page, "CS 341");
    await expect(cs341).toContainText(/Open\s*4 of 4 lectures/);
    await expect(sectionRows(cs341)).toHaveCount(2);
    const first = cs341.locator('[data-class-number="5607"]');
    await expect(first).toContainText("LEC 001");
    await expect(first).toContainText("Tue Thu");
    await expect(first).toContainText("10:00–11:20");
    await cs341.getByRole("button", { name: "Show all 9" }).click();
    await expect(sectionRows(cs341)).toHaveCount(9);
    await expect(cs341.getByRole("button", { name: "Show 2" })).toHaveAttribute("aria-expanded", "true");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("from 768 to 1200 wide, keeps the summary clear of its button and the section table inside the row, with no sideways scroll", async ({
    page,
    openDemo,
    isMobile,
  }) => {
    test.skip(isMobile, "The phone project is 360px wide; its own test checks the overflow there.");
    await openDemo(`${COURSES}?q=CS+341`);
    const cs341 = row(page, "CS 341");
    const words = cs341.getByText("4 of 4 lectures", { exact: true });
    const toggle = cs341.getByRole("button", { name: /^Show (all 9|2)$/ });
    // The table's own box can stay inside while its fixed columns run out of it: measure the cells.
    const cells = sectionRows(cs341).first().getByRole("cell");
    await expect(words).toBeVisible();

    const expectFits = async (width: number, rows: number) => {
      await page.setViewportSize({ width, height: 900 });
      await expect(sectionRows(cs341)).toHaveCount(rows);
      const [wordsBox, toggleBox, tagBox, actionsBox, rowBox] = await Promise.all([
        boxOf(words),
        boxOf(toggle),
        boxOf(cells.first()),
        boxOf(cells.last()),
        boxOf(cs341),
      ]);
      const apart = wordsBox.x + wordsBox.width <= toggleBox.x || toggleBox.y >= wordsBox.y + wordsBox.height;
      expect(apart, `at ${width}px the words and "${await toggle.textContent()}" overlap`).toBe(true);
      expect(await page.evaluate(CS341_WORDS_CUT), `at ${width}px the words are cut`).toBe(0);
      expect(tagBox.x, `at ${width}px the section table starts before the row`).toBeGreaterThanOrEqual(rowBox.x);
      expect(actionsBox.x + actionsBox.width, `at ${width}px the section actions run past the row`).toBeLessThanOrEqual(rowBox.x + rowBox.width);
      expect(await page.evaluate(OVERFLOW), `at ${width}px something scrolls sideways`).toEqual([0, 0]);
    };

    const widths = [768, 800, 1024, 1200];
    for (const width of widths) await expectFits(width, 2);
    await toggle.click();
    for (const width of widths) await expectFits(width, 9);
  });

  test("pays out when the course meets on hover and on keyboard focus, in place of the description", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "Phones print no description, so there is nothing to swap.");
    await openDemo(`${COURSES}?q=ECON+101`);
    const econ = row(page, "ECON 101");
    await expect(econ).toContainText(/Open\s*5 of 5 lectures/);
    const meets = econ.getByText(/^Lectures Mon Tue Wed Thu, /);
    const description = econ.getByText(/^This course provides an introduction/);
    await expect(meets).toHaveCSS("opacity", "0");
    await econ.getByRole("heading").hover();
    await expect(meets).toHaveCSS("opacity", "1");
    await expect(description).toHaveCSS("opacity", "0");
    await page.mouse.move(0, 0);
    await expect(meets).toHaveCSS("opacity", "0");
    // From the sort, the next stop is the course's title.
    await page.getByRole("combobox", { name: "Sort" }).focus();
    await page.keyboard.press("Tab");
    await expect(econ.getByRole("link")).toBeFocused();
    await expect(meets).toHaveCSS("opacity", "1");
    // A click on the row's own button does not.
    await econ.getByRole("button", { name: "Show all 7" }).click();
    await page.mouse.move(0, 0);
    await expect(meets).toHaveCSS("opacity", "0");
  });

  test("says a course is not offered in the term, with nothing to add (CO-27)", async ({ page, openDemo }) => {
    // A to Z opens on courses with no sections this term.
    await openDemo(`${COURSES}?sort=alpha`);
    const first = row(page, "SDS 421R");
    await expect(first).toContainText("Not offered in Winter 2027");
    await expect(first.getByRole("button")).toHaveCount(0);
  });

  test("watches a full section and adds a section to a schedule (CO-33 to CO-35, AS-03)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?q=CS+479`);
    const cs479 = row(page, "CS 479");
    await expect(cs479).toContainText(/Full\s*all 3 lectures/);
    const full = cs479.locator('[data-class-number="6073"]');
    await full.getByRole("button", { name: "Watch CS 479 LEC 001" }).click();
    await expect(full.getByRole("link", { name: /CS 479 LEC 001 is on your watchlist/ })).toBeVisible();

    await cs479.getByRole("button", { name: "Show all 4" }).click();
    await cs479.locator('[data-class-number="6298"]').getByRole("button", { name: "Add CS 479 TST 101 to a schedule" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio").first().click();
    await dialog.getByRole("button", { name: /^Add to / }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^Added CS 479 TST 101 to /)).toBeVisible();
  });

  test("draws the older numeric format honestly (CO-30)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?q=CS+341`, { scenario: "sparse" });
    const cs341 = row(page, "CS 341");
    await expect(cs341).toContainText(/of \d+ sections/);
    await expect(cs341.locator("[data-class-number]").first()).toContainText(/Sec \d+/);
    await expect(cs341).not.toContainText("null");
  });

  test("opens a course from its title, by keyboard too (CO-23, G-21)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?q=CS+341`);
    const link = row(page, "CS 341").getByRole("link", { name: "CS 341 Algorithms" });
    await expect(link).toHaveAttribute("href", "/app/courses/CS%20341");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/courses\/CS%20341$/);
  });
});

test.describe("paging and coming back", () => {
  test("loads the next 30 near the end until the last, short page (CO-13)", async ({ page, openDemo }) => {
    const searches = recordSearches(page);
    await openDemo(COURSES);
    await expect(page.getByRole("article").first()).toHaveAttribute("aria-setsize", "166");
    // Each scroll to the end brings one more page, not a run of them.
    for (let pages = 2; pages <= 6; pages += 1) {
      await page.evaluate(TO_THE_END);
      await expect.poll(() => searches.length, { timeout: 15_000 }).toBe(pages);
      await page.waitForTimeout(300);
      expect(searches).toHaveLength(pages);
    }
    await page.evaluate(TO_THE_END);
    await expect(page.getByRole("article").last()).toHaveAttribute("aria-posinset", "166");
    await page.waitForTimeout(800);
    expect(searches.map((params) => params.get("offset"))).toEqual(["0", "30", "60", "90", "120", "150"]);
  });

  test("draws only the rows near the view however far the list has loaded, and keeps the focused row, the reading order and the place (ruling 13k)", async ({
    page,
    openDemo,
  }) => {
    const searches = recordSearches(page);
    await openDemo(COURSES);
    // The same budget as each page below: on a loaded machine the first page can take over 5 s too.
    await expect(page.getByRole("article").first()).toBeVisible({ timeout: 15_000 });
    // Page by page: after a page is asked for, wait for its first row to be drawn and for the browser
    // to draw a frame, then scroll to the end again. Scrolled while the page is on its way, the view
    // stays at the old end, which the page then pushes far below, and nothing more is asked for.
    // Scrolled to the new end before a frame, the end's observer never sees the end leave its
    // look-ahead, reports no change, and nothing more is asked for either.
    for (let pages = 2; pages <= 6; pages += 1) {
      await page.evaluate(TO_THE_END);
      await expect.poll(() => searches.length, { timeout: 15_000 }).toBe(pages);
      await expect(page.locator(`article[aria-posinset="${(pages - 1) * 30 + 1}"]`)).toHaveCount(1, { timeout: 15_000 });
      await page.evaluate(NEXT_FRAMES);
    }
    await page.evaluate(TO_THE_END);
    await expect(page.getByRole("article").last()).toHaveAttribute("aria-posinset", "166");
    // All 166 are loaded; a few screens of them are drawn, in the search's order, the list at its full height.
    const positions = await page.evaluate<number[]>(`[...document.querySelectorAll("article[data-course-id]")].map((row) => Number(row.getAttribute("aria-posinset")))`);
    expect(positions.length).toBeLessThan(60);
    expect(positions).toEqual(positions.map((_, index) => (positions[0] ?? 0) + index));
    expect(await page.evaluate<number>(`document.querySelector('section[aria-label="Courses"]').getBoundingClientRect().height`)).toBeGreaterThan(166 * 60);

    // A row that holds focus stays drawn after the list is scrolled far from it, focus stays on it,
    // and Tab goes on from it into the list, not out of it.
    const deep = await page.evaluate<{ code: string; position: number }>(focusDrawnRow("middle"));
    await expect(row(page, deep.code).getByRole("heading").getByRole("link")).toBeFocused();
    await page.evaluate(scrollMainTo(0));
    await expect(page.getByRole("article").first()).toHaveAttribute("aria-posinset", "1");
    await expect(row(page, deep.code).getByRole("heading").getByRole("link")).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await page.evaluate<number>(FOCUSED_ROW)).toBeGreaterThanOrEqual(deep.position);

    // From the last row drawn below the view, Tab moves on into the rows after it, drawn as focus brings the list along.
    await searchBox(page).focus();
    await page.evaluate(scrollMainTo(0));
    await expect(page.getByRole("article").first()).toHaveAttribute("aria-posinset", "1");
    const last = await page.evaluate<{ code: string; position: number }>(focusDrawnRow("last"));
    await expect(row(page, last.code).getByRole("heading").getByRole("link")).toBeFocused();
    for (let step = 0; step < 12; step += 1) await page.keyboard.press("Tab");
    expect(await page.evaluate<number>(FOCUSED_ROW)).toBeGreaterThan(last.position);
  });

  test("asks for the next 30 while the end is still 500px below the shell’s view, inside the look-ahead (BUG-63)", async ({ page, openDemo }) => {
    const searches = recordSearches(page);
    const offsets = () => searches.map((params) => params.get("offset"));
    await openDemo(COURSES);
    await expect(page.getByRole("article").first()).toBeVisible();
    const distances: number[] = [];
    // Keep the end 500px out of sight until the next page is asked for. Measured against the window
    // instead of the scrolling <main>, the end would only count once it showed, and never be asked for.
    await expect
      .poll(async () => {
        if (!offsets().includes("30")) distances.push(await page.evaluate<number>(END_500_BELOW));
        return offsets();
      })
      .toEqual(["0", "30"]);
    expect(Math.min(...distances)).toBeGreaterThanOrEqual(499);
    // The new page's first rows are drawn already: they sit inside the window below the view.
    await expect(page.locator('article[aria-posinset="31"]')).toHaveCount(1);
  });

  test("comes back from a course to the same results, open courses and scroll position (CO-19)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?sort=reviews`);
    const math135 = row(page, "MATH 135");
    await math135.getByRole("button", { name: "Show all 6" }).click();
    await expect(sectionRows(math135)).toHaveCount(6);
    await page.evaluate(scrollMainTo(1400));
    // Rows in view load their sections and grow, and the browser keeps the view steady by moving the
    // scroll: wait until they have loaded and the scroll rests before taking the place to come back to.
    await expect.poll(() => page.evaluate<number>(LOADING_IN_VIEW)).toBe(0);
    let scrolled = -1;
    await expect
      .poll(async () => {
        const now = await page.evaluate<number>(MAIN_SCROLL);
        const resting = now === scrolled;
        scrolled = now;
        return resting;
      })
      .toBe(true);
    expect(scrolled).toBeGreaterThan(1000);
    // The first row whose top is inside the shell's view.
    const code = await page.evaluate<string>(
      `(() => { const top = document.getElementById("main-content").getBoundingClientRect().top; return [...document.querySelectorAll("article[data-course-id]")].find((row) => row.getBoundingClientRect().top >= top)?.dataset.courseId ?? ""; })()`,
    );
    const target = row(page, code);
    const before = (await target.boundingBox())?.y;
    // A plain click event: Playwright's click would first scroll the link into view, moving the list.
    await target.getByRole("heading").getByRole("link").dispatchEvent("click");
    await expect(page).toHaveURL(new RegExp(`/app/courses/${encodeURIComponent(code)}$`));

    await page.goBack();
    await expect(page).toHaveURL(/\/app\/courses\?sort=reviews(&scenario=default)?$/);
    // The same course sits where it sat on screen.
    await expect.poll(async () => Math.abs(((await row(page, code).boundingBox())?.y ?? Number.NaN) - (before ?? Number.NaN))).toBeLessThanOrEqual(2);
    // Scrolled back up, MATH 135 still shows all its sections.
    await page.evaluate(scrollMainTo(0));
    await expect(sectionRows(row(page, "MATH 135"))).toHaveCount(6);
  });
});

test.describe("states", () => {
  test("loading: a named state, still rows and a dash for the count (CO-12, map 5.10)", async ({ page, openDemo }) => {
    await openDemo(COURSES, { scenario: "slow" });
    await expect(page.getByText("Loading courses…")).toBeVisible({ timeout: 15_000 });
    await expect(count(page)).toHaveText(/^– courses/);
    await expect(page.getByText("No courses found.")).toHaveCount(0);
    await expect(row(page, "CS 115")).toBeVisible({ timeout: 15_000 });
  });

  test("failed: what happened, when, that the search is kept, and Retry, never 'No courses found.' (CO-17); axe passes", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?q=cs`, { scenario: "errors" });
    const failure = page.getByRole("alert").filter({ hasText: "Couldn’t load courses." });
    await expect(failure).toContainText(/The server ran into a problem at \d\d:\d\d\. Your search and filters are kept\./);
    await expect(page.getByText("No courses found.")).toHaveCount(0);
    await expect(searchBox(page)).toHaveValue("cs");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    await failure.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t load courses." })).toBeVisible();
  });

  test("empty: says so, says why, and takes filters off one at a time (CO-16)", async ({ page, openDemo }) => {
    await openDemo(`${COURSES}?q=cs+999&breadth=Humanities&min=4`);
    await expect(page.getByText("No courses found.")).toBeVisible();
    await expect(page.getByText("Nothing matches “cs 999” with Humanities and a 4.0+ rating.")).toBeVisible();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await page.getByRole("button", { name: "Remove Humanities" }).click();
    await expect(page.getByText("Nothing matches “cs 999” with a 4.0+ rating.")).toBeVisible();
  });
});

test.describe("offline (G-26)", () => {
  onDesktop();
  test("puts its strip under the head, and the column heads stick under the strip", async ({ page, context, openDemo }) => {
    await openDemo(COURSES);
    await expect(page.getByRole("article").first()).toBeVisible();
    await context.setOffline(true);
    const strip = page.getByRole("main").getByRole("status").filter({ hasText: /^You’re offline\. Showing courses as they were at \d\d:\d\d\./ });
    await expect(strip).toHaveCount(1);
    await page.evaluate(scrollMainTo(1200));
    // At 800px the strip wraps to two lines; the column heads follow its height, not a fixed one.
    for (const width of [1440, 800]) {
      await page.setViewportSize({ width, height: 900 });
      const head = await page.getByRole("main").locator("header").boundingBox();
      const stripBox = await strip.boundingBox();
      expect(stripBox?.y).toBeGreaterThanOrEqual((head?.y ?? Number.NaN) + (head?.height ?? Number.NaN) - 1);
      const stripBottom = (stripBox?.y ?? Number.NaN) + (stripBox?.height ?? Number.NaN);
      await expect
        .poll(async () => (await page.getByRole("region", { name: "Courses" }).getByText(/^Sections · /).boundingBox())?.y ?? Number.NaN)
        .toBeGreaterThanOrEqual(stripBottom - 1);
    }
    await context.setOffline(false);
    await expect(strip).toHaveCount(0);
  });
});

test.describe("phones, motion and the keyboard", () => {
  test("fits a 360px phone with no sideways scroll and 44px controls (G-23)", async ({ page, openDemo, isMobile }) => {
    test.skip(!isMobile, "The phone project is 360px wide.");
    await openDemo(`${COURSES}?q=CS+479`);
    const cs479 = row(page, "CS 479");
    await expect(cs479).toContainText(/Full\s*all 3 lectures/);
    await cs479.getByRole("button", { name: "Show all 4" }).click();
    expect(await page.evaluate(OVERFLOW)).toEqual([0, 0]);
    // Quiet buttons ("Show 2", "Remove") draw a word, not a box; their invisible hit area reaches
    // 10px above and below it (the `hit-44` extension), which makes the 44px (spec j).
    const targets: [string, number][] = [];
    for (const control of await page.locator("main").locator("input[type=search], button, [role=combobox]").all()) {
      if (!(await control.isVisible())) continue;
      const box = await control.boundingBox();
      const extension = (await control.getAttribute("class"))?.split(/\s+/).includes("hit-44") === true ? 20 : 0;
      targets.push([(await control.getAttribute("aria-label")) ?? (await control.textContent())?.trim() ?? "", (box?.height ?? 0) + extension]);
    }
    expect(targets.length).toBeGreaterThan(6);
    for (const [name, height] of targets) expect(height, `${name} is ${height}px to tap`).toBeGreaterThanOrEqual(44);
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });

  test("shows everything with reduced motion (G-24)", async ({ page, openDemo }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDemo(`${COURSES}?q=MATH+135`);
    const math135 = row(page, "MATH 135");
    await expect(math135).toContainText(/Open\s*3 of 3 lectures/);
    await expect(math135.getByRole("heading")).toBeVisible();
    await expect(sectionRows(math135).first()).toBeVisible();
  });

  test("moves through the page in reading order by keyboard (G-21)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "The filters are in a sheet on phones.");
    await openDemo(`${COURSES}?q=MATH+135`);
    await expect(row(page, "MATH 135")).toContainText(/Open/);
    await searchBox(page).focus();
    await page.keyboard.press("Tab");
    await expect(choice(page, "Breadth", "All")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(choice(page, "Breadth", "Humanities")).toBeFocused();
    await expect(choice(page, "Breadth", "Humanities")).toHaveAttribute("aria-checked", "true");
    await choice(page, "Breadth", "All").click();
    const link = row(page, "MATH 135").getByRole("link");
    await link.focus();
    await page.keyboard.press("Tab");
    await expect(row(page, "MATH 135").getByRole("button", { name: "Show all 6" })).toBeFocused();
  });
});
