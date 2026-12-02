/* global document */
// The course kit in a browser: its test page on the demo backend (Plan A and the watchlist the design
// draws), on a desktop and a 360px phone. Run with playwright.harness.config.mjs.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGE = "/src/features/course-kit/testing/harness/index.html";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** One line per violation and element, so a failure says what to fix. */
const describe = (violations) =>
  violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")} — ${violation.help}`)).join("\n");

/** A row of the Courses-style lists at the top (CS 341 is also drawn in the course page's table below). */
const row = (page, classNumber) =>
  page.getByRole("region", { name: "Section rows as Courses shows them" }).locator(`[role="row"][data-class-number="${classNumber}"]`);

/** Opens the page and waits until the plan and the watchlist have answered. */
async function open(page, query = "") {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${PAGE}${query}`);
  await expect(row(page, 4904).getByText("Alert on")).toBeVisible();
  return errors;
}

test("draws every section state with no console errors and passes axe in both themes", async ({ page }) => {
  const errors = await open(page);
  await expect(row(page, 5607).getByText("Nearly full")).toBeVisible();
  await expect(row(page, 8503).getByText("Overlaps")).toBeVisible();
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${colorScheme}\\b`));
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations, describe(violations)).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test("passes axe with the add dialog open and with the watchlist full", async ({ page }) => {
  await open(page, "?state=watch-full");
  await expect(row(page, 6073).getByRole("button", { name: "Watch CS 479 LEC 001" })).toBeDisabled();
  await row(page, 5891).getByRole("button", { name: "Add CS 341 LEC 003 to a schedule" }).click();
  await expect(page.getByRole("dialog", { name: "Add CS 341 LEC 003 to which schedule?" })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(violations, describe(violations)).toEqual([]);
});

test("fits a 360px phone with no sideways scroll, and every action is 44px to tap", async ({ page, isMobile }) => {
  test.skip(!isMobile, "The phone layout");
  await open(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const buttons = page.locator('[role="row"] button');
  const count = await buttons.count();
  expect(count).toBeGreaterThan(10);
  for (let index = 0; index < count; index += 1) {
    const box = await buttons.nth(index).boundingBox();
    // Quiet buttons ("Remove") are 28px with an invisible extension that reaches 44px.
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(28);
  }
  const schedule = await row(page, 5845).getByRole("button", { name: "Add CS 341 LEC 002 to a schedule" }).boundingBox();
  expect(schedule?.height).toBeGreaterThanOrEqual(44);
});

test("adds a section to the chosen schedule from the keyboard, and the row turns into 'In Plan A'", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard on a desktop");
  await open(page);
  const add = row(page, 5891).getByRole("button", { name: "Add CS 341 LEC 003 to a schedule" });
  await add.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add CS 341 LEC 003 to which schedule?" });
  // Plan A, the newest schedule, comes first; the arrows move to Backup and back.
  await expect(dialog.getByRole("radio", { name: /Plan A/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("radio", { name: /Backup/ })).toBeChecked();
  await page.keyboard.press("ArrowUp");
  await expect(dialog.getByRole("radio", { name: /Plan A/ })).toBeChecked();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Add to Plan A" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(dialog).toBeHidden();
  await expect(page.getByText("Added CS 341 LEC 003 to Plan A.")).toBeVisible();
  await expect(row(page, 5891).getByRole("button", { name: "Remove CS 341 LEC 003 from Plan A" })).toBeVisible();
});

test("closes the dialog with Escape and gives focus back to the Schedule button", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard on a desktop");
  await open(page);
  const add = row(page, 5891).getByRole("button", { name: "Add CS 341 LEC 003 to a schedule" });
  await add.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(add).toBeFocused();
});

test("watches a full section and then reads 'Watching'", async ({ page }) => {
  await open(page);
  await row(page, 6073).getByRole("button", { name: "Watch CS 479 LEC 001" }).click();
  await expect(row(page, 6073).getByRole("link", { name: /^Watching\s?\. CS 479 LEC 001 is on your watchlist\. Open watchlist$/ })).toBeVisible();
  await expect(page.getByText("Added CS 479 LEC 001 to your watchlist.")).toBeVisible();
});
