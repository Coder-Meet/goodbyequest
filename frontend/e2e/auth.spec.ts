import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * The sign-in page (WP-11) in the demo build, in both projects (desktop, and the 360px phone). The
 * demo's flow: any @uwaterloo.ca address; an address starting with "new" signs up; code 424242
 * works, 000000 is wrong and 999999 has expired.
 *
 * A demo build starts signed in and signs in again on every page load, so each test signs out in
 * the app and then moves within it (as Back and Forward do), never reloading.
 */

const HEADING = "Sign in with your UW email.";

test.use({ timezoneId: "America/Toronto" });

/** Opens `path` inside the running app, without a page load. */
async function goWithinApp(page: Page, path: string): Promise<void> {
  await page.evaluate(`history.pushState(null, "", ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent("popstate"));`);
}

/**
 * Signs the demo student out from the rail (shown at 1280px, whatever the project's width), then
 * opens `path` signed out. Pages under /app/ go on to the sign-in page by themselves.
 */
async function openSignedOut(page: Page, openDemo: (path: string) => Promise<void>, path = "/auth"): Promise<void> {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDemo("/app/settings");
  // The rail's, not Settings' own Sign out further down the page.
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^sign out$/i }).click();
  await expect(page).toHaveURL(/\/$/);
  if (viewport !== null) await page.setViewportSize(viewport);
  await goWithinApp(page, path);
  await expect(page.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();
}

const emailField = (page: Page) => page.getByLabel("UW email");
const codeField = (page: Page) => page.getByLabel("6-digit code");

/** Sends a code to `email` and waits for the code step. */
async function sendCode(page: Page, email: string): Promise<void> {
  await emailField(page).fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(/^We sent a 6-digit code to/)).toBeVisible();
}

/** The page is no wider than the screen (G-23). */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate<number>("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  expect(overflow).toBe(0);
}

test.describe("with a session", () => {
  test("goes from every sign-in path straight to the destination, or the chat (AU-01, AU-02, AU-27)", async ({ page, openDemo }) => {
    await openDemo("/auth?redirect=%2Fapp%2Fwatchlist");
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    // The chat opens the student's last conversation in place of /app/chat (CH-02).
    await openDemo("/sign-up/verify-email-address");
    await expect(page).toHaveURL(/\/app\/chat(\/\d+)?$/);
    await openDemo("/auth?redirect=https%3A%2F%2Fevil.example%2Fapp%2Fchat");
    await expect(page).toHaveURL(/\/app\/chat(\/\d+)?$/);
  });
});

test.describe("signed out", () => {
  test("shows one form at /auth, /sign-in/* and /sign-up/*, matching the design, with no errors, and Back to home goes to / (AU-01, AU-23)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openSignedOut(page, openDemo, "/sign-in/factor-one");
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page).toHaveTitle("Sign in · GoodbyeQuest");
    await expect(page.getByRole("form", { name: "Sign in" })).toBeVisible();
    await expect(codeField(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await expect(page.getByText("Free, no ads, no paid tier · 5 watchlist sections per term")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await goWithinApp(page, "/sign-up");
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();

    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(consoleErrors).toEqual([]);
  });

  test("checks the address itself, on submit and on blur, before anything is sent (AU-04, AU-05, AU-06, AU-26, BUG-60)", async ({ page, openDemo }) => {
    await openSignedOut(page, openDemo);
    const alert = page.getByRole("alert");

    // Enter submits straight from the field: our message shows, not the browser's bubble.
    await emailField(page).fill("x9demo");
    await emailField(page).press("Enter");
    await expect(alert).toHaveText("Please enter a valid email address.");
    await expect(emailField(page)).toHaveAttribute("aria-invalid", "true");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await emailField(page).press("End");
    await emailField(page).pressSequentially("@gmail.com");
    await expect(alert).toBeHidden();
    await emailField(page).blur();
    await expect(alert).toHaveText("Only @uwaterloo.ca email addresses are allowed.");
    await expect(page.getByText(/We sent/)).toBeHidden();
    await expectNoSidewaysScroll(page);
  });

  test("signs in by keyboard alone and returns to the exact page it came from (AU-08, AU-09, AU-11, AU-12, AU-13, AU-14, AU-22, AU-27, G-21)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openSignedOut(page, openDemo, "/app/courses/CS%20341");
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fapp%2Fcourses%2FCS%2520341$/);
    const messages: string[] = [];
    page.on("console", (message) => messages.push(`${message.type()}: ${message.text()}`));

    // The skip link, the wordmark and "Back to home" come first.
    for (let presses = 0; presses < 6; presses += 1) {
      await page.keyboard.press("Tab");
      if ((await page.evaluate<string | null>("document.activeElement.getAttribute('name')")) === "email") break;
    }
    await expect(emailField(page)).toBeFocused();
    await page.keyboard.type("  X9Demo@UWaterloo.CA ");
    await page.keyboard.press("Enter");

    await expect(page.getByText(/^We sent a 6-digit code to/)).toHaveText("We sent a 6-digit code to x9demo@uwaterloo.ca.");
    await expect(page.getByText("Waiting for a code? Please check your spam or junk folder.")).toBeVisible();
    await expect(codeField(page)).toBeFocused();
    await expect(codeField(page)).toHaveAttribute("autocomplete", "one-time-code");
    await expect(codeField(page)).toHaveAttribute("inputmode", "numeric");
    await expect(page.getByRole("button", { name: "Verify & sign in" })).toBeDisabled();
    await expect(page.getByText("Enter all 6 digits")).toBeVisible();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    await expectNoSidewaysScroll(page);

    // What a paste or the keyboard's one-time-code suggestion inserts, spaces and all.
    await page.keyboard.insertText("424 242");
    await expect(codeField(page)).toHaveValue("424242");
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/app\/courses\/CS%20341$/);
    await expect(page.getByText("Welcome back.")).toBeVisible();
    expect(messages).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("creates the account for a new address, saying so before and after (AU-10, AU-14, AU-15)", async ({ page, openDemo }) => {
    await openSignedOut(page, openDemo);
    await sendCode(page, "new.student@uwaterloo.ca");
    await expect(page.getByText("There’s no account for this address yet, so this code creates one.")).toBeVisible();
    await codeField(page).fill("424242");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    await page.getByRole("button", { name: "Verify & create account" }).click();

    await expect(page).toHaveURL(/\/app\/chat(\/\d+)?$/);
    await expect(page.getByText("Account created. You’re signed in.")).toBeVisible();
  });

  test("keeps the student on the code step after a wrong or expired code (AU-18, AU-26)", async ({ page, openDemo }) => {
    await openSignedOut(page, openDemo);
    await sendCode(page, "x9demo@uwaterloo.ca");
    const alert = page.getByRole("alert");

    await codeField(page).fill("000000");
    await codeField(page).press("Enter");
    await expect(alert).toBeVisible();
    await expect(codeField(page)).toHaveAttribute("aria-invalid", "true");
    await expect(codeField(page)).toBeFocused();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await codeField(page).fill("999999");
    await expect(alert).toBeHidden();
    await codeField(page).press("Enter");
    await expect(alert).toBeVisible();
    await expect(page).toHaveURL(/\/auth$/);
    await expectNoSidewaysScroll(page);
  });

  test("goes back with the typed email kept and the code cleared, and sends a new code on Continue (AU-19)", async ({ page, openDemo }) => {
    await openSignedOut(page, openDemo);
    await sendCode(page, "X9Demo@uwaterloo.ca");
    await codeField(page).fill("000000");
    await codeField(page).press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();

    await page.getByRole("button", { name: "Use a different email" }).click();
    await expect(emailField(page)).toHaveValue("X9Demo@uwaterloo.ca");
    await expect(emailField(page)).toBeFocused();
    await expect(page.getByRole("alert")).toBeHidden();
    await expect(codeField(page)).toBeDisabled();

    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText(/^We sent a 6-digit code to/)).toHaveText("We sent a 6-digit code to x9demo@uwaterloo.ca.");
    await expect(codeField(page)).toHaveValue("");
  });

  test("lets a new code be sent after 30 seconds, and says when it went (AU-20, AU-24)", async ({ page, openDemo }) => {
    // 15:23:40 in Toronto.
    await page.clock.install({ time: new Date("2027-01-11T20:23:40.000Z") });
    await openSignedOut(page, openDemo);
    await sendCode(page, "x9demo@uwaterloo.ca");
    const resend = page.getByRole("button", { name: "Resend code" });

    await expect(resend).toBeDisabled();
    await expect(page.getByText(/^in 0:[23]\d$/)).toBeVisible();
    await page.clock.fastForward(30_000);
    await expect(resend).toBeEnabled();
    await expect(page.getByText(/^in 0:/)).toBeHidden();
    await expect(page.getByText(/We sent a new code/)).toBeHidden();

    await resend.click();
    await expect(page.getByText(/^We sent a new code to/)).toHaveText("We sent a new code to x9demo@uwaterloo.ca at 15:24.");
    await expect(resend).toBeDisabled();
    await expect(page.getByText("in 0:30")).toBeVisible();
    await expect(codeField(page)).toBeFocused();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });
});
