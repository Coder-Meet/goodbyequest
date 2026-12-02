import type { Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * The landing page (WP-10; FRONTEND-MAP 2.3, LA-01 to LA-13; DESIGN-SPEC f) in the demo build. The
 * desktop project is 1280px wide, where How it works follows the scroll; the phone project is a 360px
 * Pixel 7. A demo build starts signed in. Code that runs in the page is passed as a string: the e2e
 * project is compiled without the DOM's types.
 */

const HERO = "Goodbye, Quest.";
const onDesktop = () => test.skip(({ isMobile }) => isMobile, "A wide-screen check: the phone project has its own.");
const onPhone = () => test.skip(({ isMobile }) => !isMobile, "A phone check.");

/** Opens the landing page and waits for the chapters, which come in the page's second chunk. */
async function openLanding(page: Page, openDemo: (path: string) => Promise<void>, path = "/") {
  await openDemo(path);
  await expect(page.getByRole("heading", { level: 1, name: HERO })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toBeAttached();
}

/** Every animation on the page has run its course (the load sequence lasts about two seconds). */
const settled = (page: Page) => page.waitForFunction("document.getAnimations().every((animation) => animation.playState !== 'running')");

const scrollTo = (page: Page, y: number) => page.evaluate(`window.scrollTo(0, ${Math.round(y)})`);

/** A sentence under How it works' week; its codes are separate elements, so it is found by its paragraph. */
const sentence = (how: Locator, text: string) => how.locator("p", { hasText: text });

/**
 * Visible text set under the 12px type floor (DESIGN-SPEC j): each element with text of its own and
 * its size. A font size of 0 is how a word is kept for its block's name but not printed.
 */
const UNDER_THE_FLOOR = `[...document.querySelectorAll(".lp *")]
  .filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ""))
  .filter((element) => element.getClientRects().length > 0 && !element.closest(".sr-only"))
  .map((element) => [element.textContent.trim().slice(0, 40), parseFloat(getComputedStyle(element).fontSize)])
  .filter(([, size]) => size > 0 && size < 12)`;

/** A link's text, its height and how far its invisible hit area reaches past it, above and below. */
type LinkTarget = [text: string, height: number, reach: number];

/**
 * The links the 44px rule covers (DESIGN-SPEC j), as LinkTarget rows. A block of the week is sized by
 * its hours and a link inside a sentence may be its line's height (WCAG 2.5.8); the skip link is a 1px
 * point until it is focused. A quiet link reaches 44px through an invisible ::after drawn past its box
 * (`hit-44`), whose reach is read from its insets.
 */
const LINK_TARGETS = `[...document.querySelectorAll(".lp a")]
  .filter((link) => !link.matches(".lp-week a, p a, .sr-only"))
  .filter((link) => link.getBoundingClientRect().height > 0 && getComputedStyle(link).visibility !== "hidden")
  .map((link) => {
    const after = getComputedStyle(link, "::after");
    const extended = after.content !== "none" && after.position === "absolute";
    const reach = extended ? Math.max(0, -parseFloat(after.top)) + Math.max(0, -parseFloat(after.bottom)) : 0;
    return [link.textContent.trim().slice(0, 40), link.getBoundingClientRect().height, reach];
  })`;

/** The hero's action; the ending names the same place in a sentence. */
const heroAction = (page: Page) => page.getByRole("region", { name: HERO }).getByRole("link", { name: "Plan Winter 2027" });

/** Where an element's top is on the page, not in the window. */
async function pageTop(page: Page, locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("The element is not on the page.");
  return box.y + Number(await page.evaluate("window.scrollY"));
}

test("renders whole, makes no API call, writes no console error and passes axe in both themes (LA-11, G-21, G-25)", async ({
  page,
  openDemo,
  consoleErrors,
}) => {
  const apiCalls: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiCalls.push(request.url());
  });
  await openLanding(page, openDemo);
  await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
  await scrollTo(page, 0);
  await settled(page);
  await expectNoAxeViolations(page, { colorScheme: "light" });
  await expectNoAxeViolations(page, { colorScheme: "dark" });
  expect(apiCalls).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test.describe("the way in (LA-01, LA-03, LA-10)", () => {
  test("takes a signed-in student from Go to app to the chat", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    const banner = page.getByRole("banner");
    await expect(banner.getByRole("link")).toHaveCount(2);
    await expect(banner.getByRole("link", { name: "GoodbyeQuest, home" })).toHaveAttribute("href", "/");
    await banner.getByRole("link", { name: "Go to app" }).click();
    await expect(page).toHaveURL(/\/app\/chat/);
  });

  test("after signing out, offers Sign in and sends the action to sign-in", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "Signs out from the wide-screen sidebar.");
    await openDemo("/app/chat");
    await page.getByRole("button", { name: /^sign out$/i }).click();
    await expect(page.getByRole("heading", { level: 1, name: HERO })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth");
    for (const action of await page.getByRole("link", { name: /^Plan Winter 2027/ }).all()) await expect(action).toHaveAttribute("href", "/auth");

    await page.getByRole("main").getByRole("link", { name: /^Plan Winter 2027/ }).first().click();
    await expect(page).toHaveURL(/\/auth$/);
  });

  test("jumps from the index to a chapter, and from the footer’s How it works to the steps (BUG-58)", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    await page.getByRole("navigation", { name: "On this page" }).getByRole("link", { name: "What’s free" }).click();
    await expect(page).toHaveURL(/#limits$/);
    await expect(page.getByRole("heading", { name: "What’s free, and where it stops." })).toBeInViewport();
    await expect(page.getByRole("term").filter({ hasText: "Watchlist" })).toBeInViewport();

    await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "How it works" }).click();
    await expect(page).toHaveURL(/#how-it-works$/);
    const how = page.locator("#how-it-works");
    await expect(how.getByRole("heading", { name: "Schedule AI fixes conflict 01 on your week." })).toBeInViewport();
    await expect(how.getByRole("listitem")).toHaveCount(3);
  });

  test("opens at the chapter a link names", async ({ page, openDemo }) => {
    await openLanding(page, openDemo, "/#about");
    await expect(page.getByText("You still enrol on Quest. I can’t fix that part.", { exact: false })).toBeInViewport();
  });

  test("starts the keyboard at Skip to content, which lands on the page", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });
});

test.describe("the ways to reach Meet (LA-07, LA-08)", () => {
  test("opens the support page in a new tab when the widget cannot load, and loads nothing before it is asked for", async ({
    page,
    context,
    openDemo,
  }) => {
    const widgetRequests: string[] = [];
    await context.route("https://cdnjs.buymeacoffee.com/**", (route) => {
      widgetRequests.push(route.request().url());
      return route.abort("blockedbyclient");
    });
    await context.route("https://buymeacoffee.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Support</title>" }));
    await openLanding(page, openDemo);
    expect(widgetRequests).toEqual([]);

    const support = page.getByRole("contentinfo").getByRole("link", { name: /^Buy me a coffee/ });
    const [tab] = await Promise.all([context.waitForEvent("page"), support.click()]);
    await tab.waitForLoadState();
    expect(tab.url()).toBe("https://buymeacoffee.com/coursematch");
    // Pointing at the link asked for the widget once; the block made the link open the page instead.
    await expect.poll(() => widgetRequests.length).toBe(1);
  });

  test("opens GitHub and LinkedIn in a new tab without an opener", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    for (const name of ["GitHub", "LinkedIn"]) {
      const links = page.getByRole("link", { name: `${name} (opens in a new tab)` });
      await expect(links).toHaveCount(2);
      for (const link of await links.all()) {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      }
    }
  });
});

test.describe("the hero on a wide screen", () => {
  onDesktop();

  test("pays out a block’s time and class number on hover and on keyboard focus (DESIGN-SPEC h)", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    const block = page.getByRole("link", { name: /^ECON 101 LEC 002, Mon/ });
    const card = block.locator(".lp-hblk__more");
    await expect(card).toHaveCSS("opacity", "0");
    await block.hover();
    await expect(card).toHaveCSS("opacity", "1");
    await expect(card).toContainText("class 3105");

    await page.mouse.move(0, 0);
    await expect(card).toHaveCSS("opacity", "0");
    await page.getByRole("link", { name: /^MATH 135 LEC 001, Mon/ }).focus();
    await page.keyboard.press("Tab");
    await expect(block).toBeFocused();
    await expect(card).toHaveCSS("opacity", "1");
  });

  test("tabs in reading order: the side column’s index straight after the top line, then the action", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    await page.getByRole("banner").getByRole("link", { name: "Go to app" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("navigation", { name: "On this page" }).getByRole("link", { name: "One course, one row" })).toBeFocused();
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("Tab");
    await expect(heroAction(page)).toBeFocused();
  });

  test("prints nothing under 12px", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    expect(await page.evaluate(UNDER_THE_FLOOR)).toEqual([]);
  });

  test("draws every decorative style: the week’s rules, the fields, the strike and the grounds (LA-13, BUG-56)", async ({ page, openDemo }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await openLanding(page, openDemo);
    await settled(page);
    await expect(page.locator(".lp-week__lines")).toHaveCSS("background-image", /linear-gradient/);
    await expect(page.getByRole("link", { name: /^CS 479 LEC 001, Mon/ })).toHaveCSS("background-color", "rgb(163, 129, 255)");
    await expect(page.locator(".lp-go")).toHaveCSS("background-color", "rgb(31, 69, 214)");
    expect((await page.locator(".lp-strike").boundingBox())?.width).toBeGreaterThan(100);
    await expect(page.locator("#how-it-works")).toHaveCSS("background-color", "rgb(20, 20, 18)");
    const sky = page.getByRole("region", { name: "What’s free, and where it stops." });
    await expect(sky).toHaveCSS("background-color", "rgb(102, 192, 249)");
    // The Sky chapter's 1px rules are its ink at 32%; only the rules that open a table are full ink.
    const limitRule = sky.locator(".lp-rate__row").first();
    const restRule = sky.locator(".lp-rest__row").first();
    await expect(limitRule).toHaveCSS("border-bottom-color", "rgba(18, 57, 81, 0.32)");
    await expect(restRule).toHaveCSS("border-bottom-color", "rgba(18, 57, 81, 0.32)");
    await expect(sky.locator(".lp-rest")).toHaveCSS("border-top-color", "rgb(18, 57, 81)");
    await expect(page.locator(".lp-cno").last()).toHaveCSS("background-color", "rgb(74, 245, 241)");

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("#how-it-works")).toHaveCSS("background-color", "rgb(16, 26, 58)");
    await expect(sky).toHaveCSS("background-color", "rgb(18, 57, 81)");
    await expect(limitRule).toHaveCSS("border-bottom-color", "rgba(102, 192, 249, 0.32)");
    await expect(restRule).toHaveCSS("border-bottom-color", "rgba(102, 192, 249, 0.32)");
  });

  test("turns the course row’s quiet Remove red on hover, as every Remove (DESIGN-SPEC e)", async ({ page, openDemo }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await openLanding(page, openDemo);
    const remove = page.getByRole("link", { name: "Remove CS 479 LEC 003 from Plan A" });
    await remove.scrollIntoViewIfNeeded();
    // At rest it is not red. (A function given as a string is not called with the element, so it is not read that way.)
    await expect(remove).not.toHaveCSS("color", "rgb(163, 35, 27)");
    await remove.hover();
    await expect(remove).toHaveCSS("color", "rgb(163, 35, 27)");
  });

  test("opens How it works on the state the scroll gives, with no crossfade from another and nothing announced", async ({ page, openDemo }) => {
    // Notes the section the moment it enters the page (React reads the scroll before that task ends),
    // and again two frames later: the sentences of other states must be invisible both times, not
    // fading out, and the sentence is not a live region until the section has settled.
    await page.addInitScript(`
      const look = (how) => ({
        step: how.dataset.step,
        live: how.querySelector(".lp-how__sentences").getAttribute("aria-live"),
        others: [...how.querySelectorAll(".lp-how__sentences [data-steps]")]
          .filter((p) => !p.dataset.steps.split(" ").includes(how.dataset.step))
          .map((p) => getComputedStyle(p).opacity),
      });
      const seen = new MutationObserver(() => {
        const how = document.getElementById("how-it-works");
        if (how === null) return;
        seen.disconnect();
        window.__howAtMount = look(how);
        requestAnimationFrame(() => requestAnimationFrame(() => { window.__howLater = look(how); }));
      });
      seen.observe(document, { childList: true, subtree: true });
    `);
    await openLanding(page, openDemo);
    await page.waitForFunction("window.__howLater !== undefined");
    const atMount = await page.evaluate("window.__howAtMount");
    const later = await page.evaluate("window.__howLater");
    expect(atMount).toEqual({ step: "1", live: null, others: ["0", "0"] });
    expect(later).toMatchObject({ step: "1", others: ["0", "0"] });
    await expect(page.locator("#how-it-works .lp-how__sentences")).toHaveAttribute("aria-live", "polite");
  });

  test("follows the scroll through the three states of How it works, with the pen on the proposal", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    const how = page.locator("#how-it-works");
    await expect(how).toHaveClass(/lp-how--linked/);
    const top = await pageTop(page, how);
    const height = (await how.boundingBox())?.height ?? 0;
    const span = height - (page.viewportSize()?.height ?? 0);

    for (const [progress, step] of [
      [0.1, "1"],
      [0.5, "2"],
      [0.9, "3"],
    ] as const) {
      await scrollTo(page, top + span * progress);
      await expect(how).toHaveAttribute("data-step", step);
    }
    await scrollTo(page, top + span * 0.5);
    await expect(how).toHaveAttribute("data-step", "2");
    await expect(how.locator(".lp-cal__proposal")).toBeVisible();
    await expect(sentence(how, "Swap CS 479 LEC 003 for LEC 001")).toBeVisible();
    await expect(sentence(how, "Applied to Plan A.")).toBeHidden();
  });
});

test.describe("with reduced motion (LA-09, G-24)", () => {
  test.use({ reducedMotion: "reduce" });

  test("shows everything at once: nothing animates, the pen is simply there and How it works holds the proposal", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    await expect(page.getByRole("img", { name: "you still enrol there, sorry" })).toBeVisible();
    expect(await page.evaluate("document.getAnimations().length")).toBe(0);
    const how = page.locator("#how-it-works");
    await expect(how).toHaveAttribute("data-step", "2");
    await expect(how).not.toHaveClass(/lp-how--linked/);
    await sentence(how, "Swap CS 479 LEC 003 for LEC 001").scrollIntoViewIfNeeded();
    await expect(sentence(how, "Swap CS 479 LEC 003 for LEC 001")).toBeVisible();
  });
});

test.describe("on a 360px phone (LA-05, G-23, BUG-58)", () => {
  onPhone();

  test("fits without sideways scrolling, keeps the way in and the chapter index, and passes axe", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    await expect(page.getByRole("banner").getByRole("link", { name: "Go to app" })).toBeInViewport();
    const index = page.getByRole("navigation", { name: "On this page" });
    await expect(index.getByRole("link")).toHaveCount(4);
    await index.scrollIntoViewIfNeeded();
    await expect(index).toBeVisible();
    const pageHeight = Number(await page.evaluate("document.documentElement.scrollHeight"));
    for (const share of [0.25, 0.5, 0.75, 1]) {
      await scrollTo(page, pageHeight * share);
      expect(Number(await page.evaluate("document.documentElement.scrollWidth"))).toBeLessThanOrEqual(360);
    }
    await scrollTo(page, 0);
    await settled(page);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });

  test("tabs in reading order: the action after the lede, the index after the hero", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    await page.getByRole("banner").getByRole("link", { name: "Go to app" }).focus();
    await page.keyboard.press("Tab");
    await expect(heroAction(page)).toBeFocused();
    await page.getByRole("link", { name: /^BET 210 LEC 081/ }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("navigation", { name: "On this page" }).getByRole("link", { name: "One course, one row" })).toBeFocused();
  });

  test("prints nothing under 12px", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    expect(await page.evaluate(UNDER_THE_FLOOR)).toEqual([]);
  });

  test("gives every link outside the week and outside a sentence a 44px target", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    const targets = await page.evaluate<LinkTarget[]>(LINK_TARGETS);
    expect(targets.length).toBeGreaterThan(15);
    expect(targets.filter(([, height, reach]) => height + reach < 44)).toEqual([]);
  });

  test("sets title 1 at its phone size, 28 / 30 (DESIGN-SPEC d.1)", async ({ page, openDemo }) => {
    await openLanding(page, openDemo);
    for (const name of ["The advisor reads the same rows.", "The rest, briefly."]) {
      const heading = page.getByRole("heading", { name });
      await expect(heading).toHaveCSS("font-size", "28px");
      await expect(heading).toHaveCSS("line-height", "30px");
    }
  });
});
