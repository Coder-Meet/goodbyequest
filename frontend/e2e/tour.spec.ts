import type { Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * The product tour (FRONTEND-MAP 2.5, TO-01 to TO-16) in the demo build, on the desktop and on a
 * 360px phone. Each test starts in a fresh browser context, so the demo student has not seen the
 * tour unless a test stores that it has. e2e code has no DOM types, so page-side code is text.
 */

/**
 * Opens a path as the test's browser context left it. Not the fixtures' `openDemo`, which is to start
 * every other spec with the tour already seen: this spec is
 * about a student who has not seen it.
 */
async function open(page: Page, path: string) {
  await page.goto(path);
  // Set by src/demo/start.ts once the mock backend runs, before the app renders.
  await page.waitForFunction("window.__GQ_DEMO__ === true");
}

const TITLES = ["Plan here, enrol on Quest", "AI course advisor", "Schedule builder", "Course explorer", "Watchlist and alerts", "Terms"] as const;
/** Each card's navigation destination. */
const PAGES = [null, "/app/chat", "/app/schedule", "/app/courses", "/app/watchlist", "/app/settings"];
/** The demo student's last conversation, which the chat opens in place of /app/chat (CH-02). */
const LAST_CHAT = "/app/chat/9301";
/** Where a card's destination lands: the chat replaces its own address with the last conversation. */
const landsOn = (path: string) => (path === "/app/chat" ? LAST_CHAT : path);

/** The demo student's tour, `gq:<user id>:tour` (the id is DEMO_USER's, in src/demo/demoSession.ts). */
const TOUR_KEY = "gq:demo-user:tour";
const OLD_SEEN = "coursematch-tour-seen";
const OLD_STEP = "coursematch-tour-step";

const tourState = (state: { seen: boolean; step: number }) => JSON.stringify({ version: 1, state, keepOnSignOut: true });

/** Puts values in storage before the app starts on every load, keeping any the app has written since. */
async function seedStorage(page: Page, entries: Record<string, string>) {
  await page.addInitScript(
    `for (const [key, value] of Object.entries(${JSON.stringify(entries)})) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);`,
  );
}

const stored = (page: Page, key: string) => page.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(key)})`);
const storedTour = async (page: Page): Promise<unknown> => JSON.parse((await stored(page, TOUR_KEY)) ?? "null");
const pathname = (page: Page) => new URL(page.url()).pathname;
/** The demo's own links carry `?scenario=`; the tour's navigation does not, so paths are compared alone. */
const expectPath = (page: Page, path: string) => expect(page).toHaveURL((url) => url.pathname === path);

const tour = (page: Page) => page.getByRole("dialog");
function card(page: Page, step: number) {
  const name = TITLES[step];
  if (name === undefined) throw new RangeError(`The tour has no card ${step + 1}.`);
  return page.getByRole("dialog", { name });
}
const button = (page: Page, name: string) => tour(page).getByRole("button", { name, exact: true });

/** Waits until the app has nothing left to load, so a tour that was going to open would be open. */
async function settled(page: Page) {
  await expect(page.locator("#main-content")).toBeAttached();
  await page.waitForLoadState("networkidle");
}

/** Closed for good on card `step + 1`, which the account keeps (a replay starts at card 1 anyway). */
async function expectClosedForGood(page: Page, step: number) {
  await expect(tour(page)).toBeHidden();
  expect(await storedTour(page)).toMatchObject({ state: { seen: true, step } });
  expect(await stored(page, OLD_SEEN)).toBe("true");
  expect(await stored(page, OLD_STEP)).toBeNull();
}

test.describe("opening by itself (TO-01, G-17)", () => {
  test("opens on the first /app page a new student loads, without moving them, and not again once closed", async ({ page }) => {
    await open(page, "/app/courses");
    await expect(card(page, 0)).toBeVisible();
    expect(pathname(page)).toBe("/app/courses");

    await button(page, "Skip tour").click();
    await expectClosedForGood(page, 0);
    await page.reload();
    await settled(page);
    await expect(tour(page)).toHaveCount(0);
  });

  test("does not open for a student who saw the old app’s tour", async ({ page }) => {
    await seedStorage(page, { [OLD_SEEN]: "true" });
    await open(page, "/app/chat");
    await settled(page);
    await expect(tour(page)).toHaveCount(0);
    expect(await storedTour(page)).toMatchObject({ state: { seen: true } });
  });
});

test.describe("the cards (TO-02, TO-03, TO-04, TO-05, TO-15, TO-16)", () => {
  test("shows six cards with a counter, opens each card’s page behind it, and ends on AI Chat", async ({ page, consoleErrors }) => {
    await open(page, "/app/watchlist");
    for (const [step, title] of TITLES.entries()) {
      await expect(card(page, step)).toBeVisible();
      await expect(tour(page)).toContainText(`${step + 1} of 6`);
      await expect(button(page, "Skip tour")).toBeVisible();
      await expect(button(page, "Back")).toHaveCount(step === 0 ? 0 : 1);
      await expectPath(page, landsOn(PAGES[step] ?? "/app/watchlist"));
      if (title === "Terms") break;
      await button(page, "Next").click();
    }
    await expect(tour(page)).toContainText("Spring 2027 course data is available.");
    await expect(tour(page)).not.toContainText("Summer");

    await button(page, "Back").click();
    await expect(card(page, 4)).toBeVisible();
    await expectPath(page, "/app/watchlist");
    await button(page, "Next").click();
    await expect(button(page, "Next")).toHaveCount(0);
    await button(page, "Get started").click();
    await expectClosedForGood(page, 5);
    await expectPath(page, LAST_CHAT);
    expect(consoleErrors).toEqual([]);
  });

  test("closes where it is with Skip tour on a later card, and drops the old app’s resume point", async ({ page }) => {
    // The old app's step, as a rollback would write it after the account imported the old keys.
    await seedStorage(page, { [TOUR_KEY]: tourState({ seen: false, step: 3 }), [OLD_STEP]: "1" });
    await open(page, "/app/courses");
    await expect(card(page, 3)).toBeVisible();
    expect(await stored(page, OLD_STEP)).toBe("1");
    await button(page, "Skip tour").click();
    await expectClosedForGood(page, 3);
    expect(pathname(page)).toBe("/app/courses");
  });
});

test.describe("closing (TO-06, TO-07)", () => {
  test("closes for good with the close button", async ({ page }) => {
    await open(page, "/app/chat");
    await button(page, "Close the tour").click();
    await expectClosedForGood(page, 0);
  });

  test("ignores clicks on the dimmed page, and closes for good with Escape", async ({ page }) => {
    await open(page, "/app/chat");
    await expect(card(page, 0)).toBeVisible();
    const viewport = page.viewportSize();
    await page.mouse.click(Math.round((viewport?.width ?? 360) / 2), 80);
    await page.mouse.click(Math.round((viewport?.width ?? 360) / 2), Math.round((viewport?.height ?? 780) / 3));
    await expect(card(page, 0)).toBeVisible();
    // Nothing is stored for a new student until the tour moves or closes.
    expect(await storedTour(page)).toBeNull();
    expect(await stored(page, OLD_SEEN)).toBeNull();

    await page.keyboard.press("Escape");
    await expectClosedForGood(page, 0);
    await page.reload();
    await settled(page);
    await expect(tour(page)).toHaveCount(0);
  });
});

test.describe("resuming and history (TO-08, TO-09, TO-10, TO-11)", () => {
  test("resumes on the same card after a reload, and keeps a deep link where it is", async ({ page }) => {
    await open(page, "/app/watchlist");
    await button(page, "Next").click();
    await button(page, "Next").click();
    await expect(card(page, 2)).toBeVisible();
    await expectPath(page, "/app/schedule");

    await page.reload();
    await expect(card(page, 2)).toBeVisible();
    expect(pathname(page)).toBe("/app/schedule");

    await page.goto("/app/courses/CS%20341");
    await expect(card(page, 2)).toBeVisible();
    await settled(page);
    expect(pathname(page)).toBe("/app/courses/CS%20341");
  });

  test("replaces history: Back during the tour is not undone, and after the tour Back skips the tour’s pages", async ({ page }) => {
    await seedStorage(page, { [TOUR_KEY]: tourState({ seen: true, step: 0 }) });
    await open(page, "/app/watchlist");
    await settled(page);
    // The student opens Courses, where the tour has been left on its first card.
    await page.evaluate(`localStorage.setItem(${JSON.stringify(TOUR_KEY)}, ${JSON.stringify(tourState({ seen: false, step: 0 }))})`);
    await page.goto("/app/courses");
    await expect(card(page, 0)).toBeVisible();
    const entries = await page.evaluate<number>("history.length");

    await button(page, "Next").click();
    await button(page, "Next").click();
    await expectPath(page, "/app/schedule");
    expect(await page.evaluate<number>("history.length")).toBe(entries);

    await page.goBack();
    await expectPath(page, "/app/watchlist");
    await settled(page);
    expect(pathname(page)).toBe("/app/watchlist");

    await page.goForward();
    await expect(card(page, 2)).toBeVisible();
    expect(pathname(page)).toBe("/app/schedule");
    for (let step = 2; step < 5; step += 1) await button(page, "Next").click();
    await button(page, "Get started").click();
    await expectPath(page, LAST_CHAT);
    await page.goBack();
    await expectPath(page, "/app/watchlist");
  });

  test("keeps the card and the page on the same step after a double click on Next", async ({ page }) => {
    await open(page, "/app/watchlist");
    await button(page, "Next").dblclick();
    await expect(card(page, 2)).toBeVisible();
    await expectPath(page, "/app/schedule");
    await settled(page);
    expect(pathname(page)).toBe("/app/schedule");
    await expect(card(page, 2)).toBeVisible();
  });
});

test("Replay tour in Settings reopens the tour on its first card at once, over AI Chat (TO-12)", async ({ page }) => {
  await seedStorage(page, { [TOUR_KEY]: tourState({ seen: true, step: 0 }) });
  await open(page, "/app/settings");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: /^Replay tour$/i }).click();
  await expect(card(page, 0)).toBeVisible();
  await expect(page.getByText("Starting tour…")).toBeVisible();
  await expectPath(page, LAST_CHAT);
});

test.describe("a modal card (TO-13, G-21)", () => {
  test("takes focus, keeps it, is used by keyboard alone, and leaves the page behind out of reach", async ({ page }) => {
    await open(page, "/app/courses");
    await expect(button(page, "Next")).toBeFocused();
    await expect(tour(page)).toHaveAttribute("aria-modal", "true");
    await expect(button(page, "Close the tour")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);

    for (let press = 0; press < 6; press += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate<boolean>("document.activeElement?.closest('[role=dialog]') !== null")).toBe(true);
    }
    await button(page, "Next").focus();
    for (let step = 1; step < 6; step += 1) {
      await page.keyboard.press("Enter");
      await expect(card(page, step)).toBeVisible();
      await expect(tour(page).getByRole("button", { name: step === 5 ? "Get started" : "Next" })).toBeFocused();
    }
    await page.keyboard.press("Shift+Tab");
    await expect(button(page, "Back")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(card(page, 4)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tour(page)).toBeHidden();
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("starts at the first card when a saved step is not a card (TO-14, BUG-59)", async ({ page }) => {
    await seedStorage(page, { [TOUR_KEY]: tourState({ seen: false, step: 2.5 }) });
    await open(page, "/app/chat");
    await expect(card(page, 0)).toBeVisible();
    await expect(tour(page)).toContainText("1 of 6");
  });

  test("starts at the first card when the old app saved a step that is not a card, and leaves that step to the old app", async ({ page }) => {
    await seedStorage(page, { [OLD_STEP]: "2.5" });
    await open(page, "/app/chat");
    await expect(card(page, 0)).toBeVisible();
    // Never deleted on import: a rollback to the previous deployment finds what it stored.
    expect(await stored(page, OLD_STEP)).toBe("2.5");
  });
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Drawn extends Box {
  /** The rail or tab bar the link is in. */
  region: Box;
}

/** The navigation link to `path` the shell draws at this width (outside the page), or null. */
async function navigationLink(page: Page, path: string) {
  return page.evaluate<Drawn | null>(`(() => {
    for (const link of document.querySelectorAll('nav a[href="${path}"]')) {
      const box = link.getBoundingClientRect();
      if (link.closest("main") !== null || box.width === 0 || box.height === 0) continue;
      const regionBox = (link.closest("aside") ?? link.closest("nav")).getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, region: { x: regionBox.x, y: regionBox.y, width: regionBox.width, height: regionBox.height } };
    }
    return null;
  })()`);
}

/** The ring sits inside the link it marks, 2 to 6px from its edges. */
async function expectRingOn(page: Page, path: string) {
  const ring = page.locator("[data-tour-ring]");
  if ((await navigationLink(page, path)) === null) {
    await expect(ring).toHaveCount(0);
    return;
  }
  await expect(ring).toBeVisible();
  // The link is read again on each try: links move while the page behind settles (the chat's
  // list leaves the rail when the tour moves on from the chat, lifting the links below it).
  await expect
    .poll(async () => {
      const link = await navigationLink(page, path);
      const box = await ring.boundingBox();
      if (link === null || box === null) return false;
      const inset = [box.x - link.x, box.y - link.y, link.x + link.width - (box.x + box.width), link.y + link.height - (box.y + box.height)];
      return inset.every((gap) => gap >= 1.5 && gap <= 6.5);
    })
    .toBe(true);
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box ?? { x: 0, y: 0, width: 0, height: 0 };
}

/** What the tour draws, read in one go so that every value is from the same frame. */
interface Overlay {
  /** The card's Radix state: "closed" while it animates out. */
  state: string | null;
  title: string | null;
  counter: string | null;
  card: Box | null;
  scrim: Box | null;
  /** The scrim's own background: clear when it frames the navigation, the dim when it covers everything. */
  scrimGround: string | null;
  ring: Box | null;
}

async function overlay(page: Page): Promise<Overlay> {
  return page.evaluate<Overlay>(`(() => {
    const box = (element) => {
      if (element === null) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const card = document.querySelector("[role=dialog]");
    const scrim = document.querySelector("[data-tour-scrim]");
    return {
      state: card?.getAttribute("data-state") ?? null,
      title: card?.querySelector("h2")?.textContent ?? null,
      counter: card?.textContent.match(/\\d of 6/)?.[0] ?? null,
      card: box(card),
      scrim: box(scrim),
      scrimGround: scrim === null ? null : getComputedStyle(scrim).backgroundColor,
      ring: box(document.querySelector("[data-tour-ring]")),
    };
  })()`);
}

const CLEAR = "rgba(0, 0, 0, 0)";

/** Waits for the card, scrim and ring to finish arriving, so their boxes are final. */
async function settledOverlay(page: Page): Promise<Overlay> {
  await page.waitForFunction(
    "[...document.querySelectorAll('[role=dialog], [data-tour-scrim], [data-tour-ring]')].every((element) => element.getAnimations().length === 0)",
  );
  return overlay(page);
}

test.describe("where the card and the ring are (DESIGN-SPEC f, G-23)", () => {
  test("rings each card’s destination in the navigation, and follows it when the window changes width", async ({ page, isMobile }) => {
    test.skip(isMobile, "Sets its own widths, the phone’s among them.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "/app/watchlist");
    await expect(card(page, 0)).toBeVisible();
    await expect(page.locator("[data-tour-ring]")).toHaveCount(0);
    for (let step = 1; step < 6; step += 1) {
      await button(page, "Next").click();
      await expect(card(page, step)).toBeVisible();
      await expectRingOn(page, PAGES[step] ?? "");
    }
    const desktopCard = await boxOf(tour(page));
    expect(desktopCard.width).toBe(400);
    expect(1440 - (desktopCard.x + desktopCard.width)).toBeCloseTo(24, 0);
    expect(900 - (desktopCard.y + desktopCard.height)).toBeCloseTo(24, 0);

    for (const width of [1000, 800, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expectRingOn(page, "/app/settings");
    }
  });

  test("is a full-width sheet at the foot of a phone, on the tab bar when there is one, with 44px buttons", async ({ page, isMobile }) => {
    test.skip(!isMobile, "The phone project’s 360px viewport.");
    await open(page, "/app/watchlist");
    await button(page, "Next").click();
    await button(page, "Next").click();
    await button(page, "Next").click();
    await button(page, "Next").click();
    await expect(card(page, 4)).toBeVisible();
    const viewport = page.viewportSize() ?? { width: 360, height: 780 };
    const sheet = await boxOf(tour(page));
    expect(sheet.x).toBe(0);
    expect(sheet.width).toBe(viewport.width);
    // On the tab bar when the shell draws one; at the foot of the screen when its menu is a closed drawer.
    const tab = await navigationLink(page, "/app/watchlist");
    expect(sheet.y + sheet.height).toBeCloseTo(tab === null ? viewport.height : tab.region.y, 0);
    await expectRingOn(page, "/app/watchlist");
    for (const name of ["Skip tour", "Back", "Next", "Close the tour"]) {
      expect((await boxOf(button(page, name))).height).toBeGreaterThanOrEqual(name === "Skip tour" ? 20 : 44);
    }
    expect(await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
  });

  test("leaves the rail or tab bar undimmed, so the ring sits on clear ground, and dims the rest", async ({ page }) => {
    await seedStorage(page, { [TOUR_KEY]: tourState({ seen: false, step: 1 }) });
    await open(page, "/app/chat");
    await expect(card(page, 1)).toBeVisible();
    await expectRingOn(page, "/app/chat");
    const drawn = await settledOverlay(page);
    const link = await navigationLink(page, "/app/chat");
    if (link === null) {
      // The phone shell's menu is a closed drawer: nothing to leave undimmed.
      const viewport = page.viewportSize() ?? { width: 360, height: 780 };
      expect(drawn.scrim).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
      expect(drawn.scrimGround).not.toBe(CLEAR);
      return;
    }
    expect(drawn.scrim).toEqual(link.region);
    expect(drawn.scrimGround).toBe(CLEAR);
    // Inside the navigation, under the ring, the topmost thing is the clear scrim; its shadow dims the rest.
    const underRing = await page.evaluate<{ scrim: boolean; ground: string; shadow: string }>(`(() => {
      const hit = document.elementFromPoint(${link.x + link.width / 2}, ${link.y + link.height / 2});
      const style = getComputedStyle(hit);
      return { scrim: hit.hasAttribute("data-tour-scrim"), ground: style.backgroundColor, shadow: style.boxShadow };
    })()`);
    expect(underRing.scrim).toBe(true);
    expect(underRing.ground).toBe(CLEAR);
    expect(underRing.shadow).toMatch(/0px 0px 0px \d+(\.\d+)?px$/);
  });

  for (const [how, step, path] of [
    ["Skip tour", 3, "/app/courses"],
    ["Get started", 5, "/app/settings"],
  ] as const) {
    test(`closes with ${how} as the card it was: same title, counter, place, scrim and ring until it has faded (DESIGN-SPEC h)`, async ({ page }) => {
      await seedStorage(page, { [TOUR_KEY]: tourState({ seen: false, step }) });
      await open(page, path);
      await expect(card(page, step)).toBeVisible();
      await expectRingOn(page, path);
      const before = await settledOverlay(page);
      // Slows the exit, so that the frames of the closing card can be read.
      await page.addStyleTag({
        content: "[role=dialog][data-state=closed], [data-tour-scrim][data-state=closed], [data-tour-ring][data-state=closed] { animation-duration: 4s !important; }",
      });

      await button(page, how).click();
      await page.waitForSelector("[role=dialog][data-state=closed]", { state: "attached" });
      const closing = await overlay(page);
      expect(closing).toMatchObject({
        state: "closed",
        title: TITLES[step],
        counter: `${step + 1} of 6`,
        scrim: before.scrim,
        scrimGround: before.scrimGround,
        ring: before.ring,
      });
      // The card leaves with opacity and an 8px drop of the same card, from the same place (the
      // drop's transform blurs its size by a fraction of a pixel).
      const [was, is] = [before.card ?? { x: 0, y: 0, width: 0, height: 0 }, closing.card ?? { x: -1, y: -1, width: -1, height: -1 }];
      expect(is.x).toBeCloseTo(was.x, 1);
      expect(is.width).toBeCloseTo(was.width, 1);
      expect(is.height).toBeCloseTo(was.height, 1);
      expect(is.y - was.y).toBeGreaterThanOrEqual(-0.1);
      expect(is.y - was.y).toBeLessThanOrEqual(8.1);

      if (how === "Skip tour") {
        // A late click on the fading card's Next (it moves, so the click is forced) moves neither card nor page.
        await button(page, "Next").click({ force: true });
        expect(await overlay(page)).toMatchObject({ state: "closed", title: TITLES[step], counter: `${step + 1} of 6` });
        await expectPath(page, path);
        expect(await storedTour(page)).toMatchObject({ state: { seen: true, step } });
      }
    });
  }
});

test("only fades in, and the ring does not travel, with reduced motion (G-24)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/app/watchlist");
  await expect(card(page, 0)).toBeVisible();
  expect(await page.evaluate<string>("getComputedStyle(document.querySelector('[role=dialog]')).animationName")).toBe("gq-fade-in");
  await button(page, "Next").click();
  await button(page, "Next").click();
  await expect(card(page, 2)).toBeVisible();
  const ringMotion = await page.evaluate<string | null>(
    "(() => { const ring = document.querySelector('[data-tour-ring]'); return ring === null ? null : getComputedStyle(ring).transitionDuration; })()",
  );
  // The phone shell's menu is a closed drawer, so there may be no ring to move.
  if (ringMotion !== null) expect(ringMotion).toBe("0s");
});

test.describe("accessibility (G-21, G-25)", () => {
  for (const step of [0, 2, 5]) {
    test(`card ${step + 1} passes axe in both themes`, async ({ page }) => {
      await seedStorage(page, { [TOUR_KEY]: tourState({ seen: false, step }) });
      await open(page, PAGES[step] ?? "/app/chat");
      await expect(card(page, step)).toBeVisible();
      await expectNoAxeViolations(page, { colorScheme: "light" });
      await expectNoAxeViolations(page, { colorScheme: "dark" });
    });
  }
});
