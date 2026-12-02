import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * The app shell (WP-04B) in the demo build: the rail, the phone header and tab bar, the term block,
 * the theme, the 404s, the error screens and the offline strip, drawn to the design. The wide
 * screens run in the desktop project at the widths they name; the phone checks run in the phone
 * project (a 360px Pixel 7, with touch).
 */
const onDesktop = () => test.skip(({ isMobile }) => isMobile, "A wide-screen check: the phone project has its own.");

const CRASHING_PAGE = "export const Component = () => { throw new TypeError(\"Cannot read properties of undefined (reading 'sections')\"); };";

test.describe("the rail, from 1200px up", () => {
  onDesktop();
  test.use({ viewport: { width: 1440, height: 900 } });

  test("holds the brand, the term, the five destinations with their counts, the theme, who is signed in and Sign out", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/schedule");
    const rail = page.getByRole("complementary", { name: "Sidebar" });
    await expect(rail).toBeVisible();
    await expect(rail).toHaveCSS("width", "240px");
    await expect(rail.getByRole("link", { name: "GoodbyeQuest, home" })).toBeVisible();
    await expect(rail.getByRole("button", { name: /^Term/ })).toContainText("Winter 2027");
    const nav = rail.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: /^AI Chat\s*, \d+$/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Watchlist\s*, \d\/5$/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Schedule/ })).toHaveAttribute("aria-current", "page");
    await expect(rail.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    await expect(rail.getByRole("region", { name: "Signed in" })).toContainText("@uwaterloo.ca");
    await expect(rail.getByRole("button", { name: "Sign out" })).toBeVisible();
    // The phone header and tab bar are not drawn at this width.
    await expect(page.getByRole("banner")).toBeHidden();
    await expect(page.getByRole("button", { name: "Account, term and sign out" })).toBeHidden();
    expect(consoleErrors).toEqual([]);
  });

  test("switches the theme from the rail, and keeps it after a reload (G-25)", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);

    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  });

  test("collapses to icons, remembers it after a reload, and passes axe that way (SH-06, SH-07)", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    const rail = page.getByRole("complementary", { name: "Sidebar" });
    await rail.getByRole("button", { name: "Sidebar labels" }).click();
    await expect(rail).toHaveCSS("width", "56px");

    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    await expect(rail).toHaveCSS("width", "56px");
    await expect(rail.getByRole("button", { name: "Sidebar labels" })).toHaveAttribute("aria-expanded", "false");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });

  test("opens the term menu: 44px radio rows, the chosen one marked, the default named", async ({ page, openDemo }) => {
    await openDemo("/app/schedule");
    await page.getByRole("button", { name: /^Term/ }).click();
    const rows = page.getByRole("menuitemradio");
    await expect(rows).toHaveText(["Winter 2027 Default", "Spring 2027"]);
    await expect(rows.first()).toHaveAttribute("aria-checked", "true");
    // Rounded: the box comes back with sub-pixel noise (43.99999).
    expect(Math.round((await rows.first().boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await expectNoAxeViolations(page, { colorScheme: "light" });
  });

  test("shows Skip to content on the first Tab, and it moves focus to the page", async ({ page, openDemo }) => {
    await openDemo("/app/chat");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();

    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });
});

test.describe("between 768 and 1199px", () => {
  onDesktop();
  test.use({ viewport: { width: 1000, height: 800 } });

  test("the rail shows icons only, with the labels as tooltips and no toggle", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    const rail = page.getByRole("complementary", { name: "Sidebar" });
    await expect(rail).toHaveCSS("width", "56px");
    await expect(rail.getByRole("button", { name: "Sidebar labels" })).toBeHidden();

    await rail.getByRole("link", { name: /^Watchlist/ }).hover();
    await expect(page.getByRole("tooltip")).toHaveText("Watchlist");
    await expectNoAxeViolations(page, { colorScheme: "light" });
  });

  test("opens who is signed in, the term, the theme and Sign out in a sheet over the rail, from its account button (SH-09)", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Account, term and sign out" }).click();
    const sheet = page.getByRole("dialog", { name: "Account" });
    await expect(sheet.getByRole("region", { name: "Signed in" })).toContainText("@uwaterloo.ca");
    await expect(sheet.getByRole("button", { name: /^Term/ })).toContainText("Winter 2027");
    await expect(sheet.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Sign out" })).toBeInViewport();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    // The term menu opens from inside the sheet, and switching there switches the app's term.
    await sheet.getByRole("button", { name: /^Term/ }).click();
    await page.getByRole("menuitemradio", { name: /^Spring 2027/ }).click();
    await expect(sheet.getByRole("button", { name: /^Term/ })).toContainText("Spring 2027");
  });
});

test.describe("on a 360px phone (SH-08, G-23)", () => {
  test.skip(({ isMobile }) => !isMobile, "Runs in the phone project.");

  test("trades the rail for a header and a tab bar of five 44px targets, with no sideways scroll", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeHidden();
    const header = page.getByRole("banner");
    await expect(header).toContainText("Courses");
    await expect(header).toContainText("Winter 2027");
    // The term is the header's small print, as the prototype's phone headers draw it (decision 10).
    await expect(header.getByText("Winter 2027", { exact: true })).toHaveCSS("font-size", "12px");
    const tabs = page.getByRole("navigation", { name: "Main" }).getByRole("link");
    await expect(tabs).toHaveText(["Chat", "Schedule", "Courses", "Watchlist", "Settings"]);
    for (const tab of await tabs.all()) {
      const box = await tab.boundingBox();
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
      expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(44);
    }
    expect(Math.round((await page.getByRole("button", { name: "Account, term and sign out" }).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBeLessThanOrEqual(360);

    await tabs.filter({ hasText: "Settings" }).click();
    await expect(page).toHaveURL(/\/app\/settings/);
    await expect(header).toContainText("Settings");
  });

  test("opens the account sheet with who is signed in, the term, the theme and Sign out, and passes axe", async ({ page, openDemo }) => {
    await openDemo("/app/schedule");
    await page.getByRole("button", { name: "Account, term and sign out" }).click();
    const sheet = page.getByRole("dialog", { name: "Account" });
    await expect(sheet.getByRole("region", { name: "Signed in" })).toContainText("@uwaterloo.ca");
    await expect(sheet.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    const signOut = sheet.getByRole("button", { name: "Sign out" });
    await expect(signOut).toBeInViewport();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await signOut.click();
    await expect(page).toHaveURL(/\/$|\/\?/);
  });

  for (const [screen, address, heading] of [
    ["the 404 inside the shell", "/app/plans", "This page isn’t offered this term."],
    ["the 404 outside it", "/plans", "This page isn’t offered this term."],
    ["a page that broke", "/app/courses", "Courses didn’t load."],
  ] as const) {
    test(`fits ${screen} in 360px, with no sideways scroll anywhere, and passes axe in both themes`, async ({ page, context, openDemo }) => {
      await context.route("**/assets/CoursesPage-*.js", (route) => route.fulfill({ contentType: "text/javascript", body: CRASHING_PAGE }));
      await openDemo(address);
      await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
      expect(await page.evaluate("document.documentElement.scrollWidth")).toBeLessThanOrEqual(360);
      // Inside the shell the page area scrolls by itself, so it must not be wider than the screen either.
      expect(await page.evaluate('(() => { const main = document.querySelector("main"); return main.scrollWidth - main.clientWidth; })()')).toBeLessThanOrEqual(0);
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });
    });
  }
});

test.describe("the 404 (SH-12, SH-13)", () => {
  onDesktop();
  test.use({ viewport: { width: 1440, height: 900 } });

  test("inside the shell: the address, the way back to AI Chat, and the ERR 404 row", async ({ page, openDemo }) => {
    await openDemo("/app/plans");
    await expect(page.getByRole("heading", { level: 2, name: "This page isn’t offered this term." })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Nothing in GoodbyeQuest lives at /app/plans.");
    await expect(page.getByText("ERR 404")).toBeVisible();

    await page.getByRole("link", { name: "Go to AI Chat" }).click();
    await expect(page).toHaveURL(/\/app\/chat/);
  });

  test("outside the shell: the sign-in page’s header, the way home and Sign in", async ({ page, openDemo }) => {
    await openDemo("/plans");
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "This page isn’t offered this term." })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();

    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/\/(\?.*)?$/);
  });
});

test.describe("signing out (SH-10)", () => {
  onDesktop();
  test.use({ viewport: { width: 1440, height: 900 } });

  test("says Signing out… with no link to follow until the home page’s code arrives, then lands on it", async ({ page, context, openDemo }) => {
    let releaseHome: () => void = () => undefined;
    const homeHeld = new Promise<void>((resolve) => {
      releaseHome = resolve;
    });
    await context.route("**/assets/LandingPage-*.js", async (route) => {
      await homeHeld;
      await route.continue();
    });
    await openDemo("/app/settings");

    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Sign out" }).click();

    await expect(page.getByRole("status").filter({ hasText: "Signing out…" })).toBeVisible();
    await expect(page.getByText("Checking your sign-in…")).toHaveCount(0);
    await expect(page.getByRole("link")).toHaveCount(0);
    releaseHome();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});

test.describe("when something breaks (G-19)", () => {
  onDesktop();
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a page that crashes is replaced in the shell by its error panel, which passes axe", async ({ page, context, openDemo }) => {
    // Page code reaches the browser through the demo's service worker, which only the context can route.
    await context.route("**/assets/CoursesPage-*.js", (route) => route.fulfill({ contentType: "text/javascript", body: CRASHING_PAGE }));
    await openDemo("/app/courses");
    const panel = page.getByRole("alert");
    await expect(panel.getByRole("heading", { level: 2, name: "Courses didn’t load." })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });

  test("a crash outside the shell shows This page broke., with Reload page, Go home and Reset saved data", async ({ page, context, openDemo }) => {
    // The sign-in page, a chunk that exports the page itself. (The landing's chunk also holds code
    // its second chunk shares, so the router reads the page from a renamed export there.)
    await context.route("**/assets/AuthPage-*.js", (route) => route.fulfill({ contentType: "text/javascript", body: CRASHING_PAGE }));
    await openDemo("/auth");
    await expect(page.getByRole("heading", { level: 1, name: "This page broke." })).toBeVisible();
    for (const name of ["Reload page", "Reset saved data"]) await expect(page.getByRole("button", { name })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });
});

test.describe("offline (G-26)", () => {
  onDesktop();
  test.use({ viewport: { width: 1440, height: 900 } });
  const PAUSES = /Search, seat counts and chat pause until you’re back\./;

  test("a screen that draws the strip puts exactly one right under its head, and it passes axe", async ({ page, context, openDemo }) => {
    // The in-shell 404 draws it under its head, as every page will with PageOfflineStrip.
    await openDemo("/app/plans");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await context.setOffline(true);
    const strip = page.getByText(PAUSES);
    await expect(strip).toHaveCount(1);
    const head = await page.getByRole("main").locator("header").boundingBox();
    const box = await strip.boundingBox();
    expect(box?.y).toBeGreaterThanOrEqual((head?.y ?? 0) + (head?.height ?? 0) - 1);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    await context.setOffline(false);
    await expect(strip).toHaveCount(0);
  });

  test("a page that draws none still gets exactly one strip, from the shell, at the top of the page area", async ({ page, context, openDemo }) => {
    // The schedule draws no strip of its own; every other page draws one under its head.
    await openDemo("/app/schedule");
    const heading = page.getByRole("heading", { level: 1 });
    await heading.waitFor();
    await context.setOffline(true);
    const strip = page.getByText(PAUSES);
    await expect(strip).toHaveCount(1);
    expect((await strip.boundingBox())?.y).toBeLessThan((await heading.boundingBox())?.y ?? 0);
  });

  test("a page outside the shell gets the app’s strip along the bottom", async ({ page, context, openDemo }) => {
    await openDemo("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await context.setOffline(true);
    await expect(page.getByText("You’re offline. Search, seat counts and chat pause until you’re back.")).toBeInViewport();
  });
});
