import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * Every data page in the error, empty, offline, sparse and slow scenarios of map 5.12, and with an
 * expired session (map 5.10), on a desktop and a 360px phone: a failure is said in place with
 * Retry and never shown as an empty page; an empty account sees each page's one empty design; the
 * oldest data shape prints honestly; a slow answer shows the page's named loading state first; going
 * offline keeps what is on screen and says so; an expired session asks once. The pages' own specs
 * hold the details; this file holds that no page is left out.
 */

const main = (page: Page) => page.getByRole("main");
/** Console lines a failing scenario is expected to print: the failed requests themselves. */
const unexpected = (errors: readonly string[]) => errors.filter((error) => !/status of (401|404|429|500)|net::ERR_FAILED|Failed to fetch/.test(error));

/** Waits until no toast is on screen: axe reads one mid-fade as low contrast, and the page is what is checked. */
async function toastsGone(page: Page) {
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });
}

/** The data pages, each with what it says when its first request fails, and what it shows while Retry runs. */
const FAILURES: readonly { name: string; path: string; says: RegExp; notEmpty: RegExp; whileRetrying?: string }[] = [
  {
    name: "Courses",
    path: "/app/courses",
    says: /^Couldn’t load courses\. The server (ran into a problem|couldn’t be reached) at \d\d:\d\d\. Your search and filters are kept\./,
    notEmpty: /No courses found/,
    // The list says it is loading while Retry runs (CO-17).
    whileRetrying: "Loading courses…",
  },
  { name: "a course", path: "/app/courses/CS%20341", says: /(had a problem|couldn’t be reached) at \d\d:\d\d\. Your schedules and watchlist are not affected\./, notEmpty: /Not offered in/ },
  { name: "a professor", path: "/app/professors/7243", says: /^(Something went wrong on our side|Can’t reach the server)/, notEmpty: /Professor not found/ },
  { name: "Schedule", path: "/app/schedule", says: /^Your schedules didn’t load\..*They are saved with your account; nothing is lost\./, notEmpty: /No courses yet/ },
  { name: "AI Chat", path: "/app/chat/9288", says: /^Failed to load chat history\./, notEmpty: /No messages in this chat yet/ },
  {
    name: "Watchlist",
    path: "/app/watchlist",
    says: /^Couldn’t load your watchlist\..*Your alerts are still on: they are checked whether or not this page is open\./,
    notEmpty: /Your watchlist is empty/,
  },
  // The usage figures go back to their loading line while Retry runs; the pages with no line of their own keep the failure, Retry busy.
  { name: "Settings", path: "/app/settings", says: /^Usage data unavailable\./, notEmpty: /\$0\.00 of \$5\.00/, whileRetrying: "Loading usage data…" },
];

for (const scenario of ["errors", "offline-ish"] as const) {
  test.describe(`the ${scenario} scenario: failures in place, with Retry`, () => {
    for (const { name, path, says, notEmpty, whileRetrying } of FAILURES) {
      test(`${name} says what failed, keeps saying it after Retry, and never shows an empty page`, async ({ page, openDemo, consoleErrors }) => {
        await openDemo(path, { scenario });
        const alert = main(page).getByRole("alert").filter({ hasText: says });
        await expect(alert).toBeVisible({ timeout: 15_000 });
        await expect(main(page)).not.toContainText(notEmpty);
        // The scenario fails every request, so Retry asks again and the failure is said again.
        const retry = alert.getByRole("button", { name: "Retry" });
        await retry.click();
        if (whileRetrying === undefined) await expect(retry).toHaveAttribute("aria-busy", "true");
        else await expect(main(page).getByText(whileRetrying)).toBeVisible();
        // The retry, and the client's own retries of the failure, settle; Retry can be pressed again.
        const again = main(page).getByRole("alert").filter({ hasText: says }).getByRole("button", { name: "Retry" });
        await expect(again).toBeEnabled({ timeout: 20_000 });
        await expect(again).not.toHaveAttribute("aria-busy", "true");
        await expect(main(page)).not.toContainText(notEmpty);
        await toastsGone(page);
        await expectNoAxeViolations(page, { colorScheme: "light" });
        expect(unexpected(consoleErrors)).toEqual([]);
      });
    }
  });
}

test.describe("the empty scenario: a new account sees each page’s own empty design", () => {
  test.use({ scenario: "empty" });

  test("Schedule gives one schedule named after the term, with the empty week and its one action", async ({ page, openDemo }) => {
    await openDemo("/app/schedule");
    await expect(page.getByRole("button", { name: /^Schedule: / })).toHaveText(/Winter 2027/, { timeout: 15_000 });
    await expect(main(page).getByText("No courses yet.")).toBeVisible();
    await expect(main(page).getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/app/courses");
  });

  test("AI Chat opens on the welcome and the quick prompts, with no chats", async ({ page, openDemo }) => {
    await openDemo("/app/chat");
    await expect(main(page).getByText("Ask about courses, sections, professors or your week.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation" }).getByRole("button")).not.toHaveCount(0);
  });

  test("a chat link the account does not have says so and starts a new chat", async ({ page, openDemo }) => {
    await openDemo("/app/chat/9288");
    await expect(main(page).getByText("That chat isn’t here any more, so this is a new one.")).toBeVisible();
  });

  test("Watchlist says it is empty, how sections get onto it, and leads to Courses", async ({ page, openDemo }) => {
    await openDemo("/app/watchlist");
    await expect(main(page).getByText("Your watchlist is empty.")).toBeVisible();
    await expect(main(page).getByText(/^0 of 5 slots$/)).toBeVisible();
    await expect(main(page).getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/app/courses");
  });

  test("Courses says no course matches a search, never a blank list", async ({ page, openDemo }) => {
    await openDemo("/app/courses?q=zzzz");
    await expect(main(page).getByText("No courses found.")).toBeVisible({ timeout: 15_000 });
  });

  test("a course the term does not offer says so, with what the course still has", async ({ page, openDemo }) => {
    await openDemo("/app/courses/ECON%20424");
    await expect(main(page).getByRole("region", { name: "Not offered in Winter 2027" })).toBeVisible({ timeout: 15_000 });
  });

  test("Settings and a professor page work for an account with nothing saved", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/settings");
    await expect(main(page).getByRole("heading", { level: 2, name: "AI usage" })).toBeVisible();
    await expect(main(page).getByRole("alert")).toHaveCount(0);
    await openDemo("/app/professors/7243");
    await expect(page.getByRole("heading", { level: 1, name: "Professor Trevor Brown" })).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });
});

/** Text that would mean a missing value was printed instead of handled. */
const LEAKED = /\bnull\b|\bundefined\b|\bNaN\b|\[object Object\]/;

test.describe("the sparse scenario: the oldest data shape, printed honestly", () => {
  test.use({ scenario: "sparse" });
  const PAGES: readonly { name: string; path: string; ready: (page: Page) => Promise<void> }[] = [
    { name: "Courses", path: "/app/courses?q=CS+341", ready: (page) => expect(page.getByRole("article", { name: /^CS 341 / })).toBeVisible({ timeout: 15_000 }) },
    { name: "a course", path: "/app/courses/CS%20341", ready: (page) => expect(page.getByRole("link", { name: "CS 341 on UW Flow (opens in a new tab)" })).toBeVisible({ timeout: 15_000 }) },
    { name: "a professor", path: "/app/professors/7243", ready: (page) => expect(page.getByRole("heading", { level: 1, name: "Professor Trevor Brown" })).toBeVisible({ timeout: 15_000 }) },
    { name: "Schedule", path: "/app/schedule?schedule=412", ready: (page) => expect(page.getByRole("button", { name: /^Schedule: Plan A/ })).toBeVisible({ timeout: 15_000 }) },
    {
      name: "AI Chat",
      path: "/app/chat/9288",
      ready: (page) => expect(page.getByRole("region", { name: "Conversation" }).getByText(/^I need to take CS 341 next term/)).toBeVisible({ timeout: 15_000 }),
    },
    { name: "Watchlist", path: "/app/watchlist", ready: (page) => expect(main(page).getByRole("table")).toBeVisible({ timeout: 15_000 }) },
    { name: "Settings", path: "/app/settings", ready: (page) => expect(main(page).getByRole("heading", { level: 2, name: "AI usage" })).toBeVisible({ timeout: 15_000 }) },
  ];
  for (const { name, path, ready } of PAGES) {
    test(`${name} prints numeric section codes and missing times, rooms and instructors without a raw value`, async ({ page, openDemo, consoleErrors }) => {
      await openDemo(path);
      await ready(page);
      await expect(main(page)).not.toContainText(LEAKED);
      await toastsGone(page);
      await expectNoAxeViolations(page, { colorScheme: "light" });
      expect(consoleErrors).toEqual([]);
    });
  }
});

test.describe("the slow scenario: each page’s named loading state, then the page", () => {
  test.use({ scenario: "slow" });
  const PAGES: readonly { name: string; path: string; loading: string | RegExp; loaded: (page: Page) => Promise<void> }[] = [
    { name: "Courses", path: "/app/courses", loading: "Loading courses…", loaded: (page) => expect(page.getByRole("article").first()).toBeVisible({ timeout: 20_000 }) },
    { name: "a course", path: "/app/courses/CS%20341", loading: "Loading CS 341…", loaded: (page) => expect(page.getByRole("link", { name: "CS 341 on UW Flow (opens in a new tab)" })).toBeVisible({ timeout: 20_000 }) },
    { name: "a professor", path: "/app/professors/7243", loading: "Loading professor…", loaded: (page) => expect(page.getByRole("heading", { level: 1, name: "Professor Trevor Brown" })).toBeVisible({ timeout: 20_000 }) },
    { name: "Schedule", path: "/app/schedule?schedule=412", loading: "Loading your schedules…", loaded: (page) => expect(page.getByRole("button", { name: /^Schedule: Plan A/ })).toBeVisible({ timeout: 20_000 }) },
    {
      name: "AI Chat",
      path: "/app/chat/9288",
      loading: "Loading this conversation…",
      loaded: (page) => expect(page.getByRole("region", { name: "Conversation" }).getByText(/^I need to take CS 341 next term/)).toBeVisible({ timeout: 20_000 }),
    },
    { name: "Watchlist", path: "/app/watchlist", loading: "Loading your watchlist…", loaded: (page) => expect(main(page).getByRole("table")).toBeVisible({ timeout: 20_000 }) },
    { name: "Settings", path: "/app/settings", loading: "Loading usage data…", loaded: (page) => expect(main(page).getByText(/of \$5\.00/)).toBeVisible({ timeout: 20_000 }) },
  ];
  for (const { name, path, loading, loaded } of PAGES) {
    test(`${name} says what it is loading while it waits, and shows the page when the answer comes`, async ({ page, openDemo, consoleErrors }) => {
      await openDemo(path);
      // The shell is up at once, waiting for the term list, then the page waits for its own data.
      await expect(page.getByText(loading).first()).toBeVisible({ timeout: 15_000 });
      await loaded(page);
      await expect(page.getByText(loading)).toHaveCount(0);
      expect(consoleErrors).toEqual([]);
    });
  }
});

test.describe("offline after loading: what is on screen stays, and the page says so", () => {
  const PAGES: readonly { name: string; path: string; ready: (page: Page) => Promise<void> }[] = [
    { name: "Courses", path: "/app/courses", ready: (page) => expect(page.getByRole("article").first()).toBeVisible({ timeout: 15_000 }) },
    { name: "a course", path: "/app/courses/CS%20341", ready: (page) => expect(page.getByRole("link", { name: "CS 341 on UW Flow (opens in a new tab)" })).toBeVisible({ timeout: 15_000 }) },
    { name: "a professor", path: "/app/professors/7243", ready: (page) => expect(page.getByRole("heading", { level: 1, name: "Professor Trevor Brown" })).toBeVisible({ timeout: 15_000 }) },
    { name: "Schedule", path: "/app/schedule?schedule=412", ready: (page) => expect(page.getByRole("button", { name: /^Schedule: Plan A/ })).toBeVisible({ timeout: 15_000 }) },
    {
      name: "AI Chat",
      path: "/app/chat/9288",
      ready: (page) => expect(page.getByRole("region", { name: "Conversation" }).getByText(/^I need to take CS 341 next term/)).toBeVisible({ timeout: 15_000 }),
    },
    { name: "Watchlist", path: "/app/watchlist", ready: (page) => expect(main(page).getByRole("table")).toBeVisible({ timeout: 15_000 }) },
    { name: "Settings", path: "/app/settings", ready: (page) => expect(main(page).getByText(/of \$5\.00/)).toBeVisible({ timeout: 15_000 }) },
  ];
  for (const { name, path, ready } of PAGES) {
    test(`${name} keeps its content and says it is offline, then drops the notice when the connection is back`, async ({ page, openDemo, context }) => {
      await openDemo(path);
      await ready(page);
      await context.setOffline(true);
      // A page with its own strip says how old its data is; the Schedule shows the shell's, which says when the connection went.
      const notice = page.getByText(/^You(’re offline\.| went offline at)/);
      await expect(notice).toBeVisible();
      await ready(page);
      await toastsGone(page);
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await context.setOffline(false);
      await expect(notice).toHaveCount(0);
    });
  }
});

test.describe("an expired session on every page (map 5.10)", () => {
  test.use({ scenario: "expired-session" });
  for (const { name, path } of FAILURES) {
    test(`${name} asks once to sign in again, and nothing else asks`, async ({ page, openDemo }) => {
      await openDemo(path);
      const dialog = page.getByRole("alertdialog", { name: "Your session expired." });
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("alertdialog")).toHaveCount(1);
      await expect(dialog.getByRole("button", { name: "Sign in again" })).toBeVisible();
    });
  }
});
