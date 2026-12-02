import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.2 A and AA, the bar G-21 and G-25 set. Best-practice rules are advice, not gates. */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type ColorScheme = "light" | "dark";

/** One line per violation and element, so a failure says what to fix without opening the report. */
function describeViolations(violations: Awaited<ReturnType<AxeBuilder["analyze"]>>["violations"]): string {
  return violations
    .flatMap((violation) => violation.nodes.map((node) => `${violation.id} (${violation.impact ?? "unknown"}): ${node.target.join(" ")} — ${violation.help}`))
    .join("\n");
}

/**
 * Runs axe on the page as it is now, in the given colour scheme. The app follows the system
 * theme, so emulating the scheme switches the theme too.
 */
export async function expectNoAxeViolations(page: Page, { colorScheme = "light" }: { colorScheme?: ColorScheme } = {}): Promise<void> {
  await page.emulateMedia({ colorScheme });
  await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${colorScheme}\\b`));
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(violations, describeViolations(violations)).toEqual([]);
}
