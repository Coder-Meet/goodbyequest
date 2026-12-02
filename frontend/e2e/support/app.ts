import { expect, type Page } from "@playwright/test";

/**
 * Moves the app to `path` as a link would, without a reload: a reload starts the demo's data again,
 * so a journey that made a schedule or watched a section has to stay in the page.
 */
export async function goInApp(page: Page, path: string): Promise<void> {
  await page.evaluate(`window.history.pushState(null, "", ${JSON.stringify(path)}); window.dispatchEvent(new PopStateEvent("popstate"));`);
}

/** The Schedule page's picker: "Schedule: Plan A". */
export const schedulePicker = (page: Page) => page.getByRole("button", { name: /^Schedule: / });

/** Creates a schedule from the picker's New schedule dialog on the Schedule page; it becomes the open one. */
export async function createSchedule(page: Page, name: string): Promise<void> {
  await schedulePicker(page).click();
  await page.getByRole("menuitem", { name: "New schedule" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  await page.keyboard.press("Enter");
  await expect(schedulePicker(page)).toHaveAccessibleName(`Schedule: ${name}`);
}
