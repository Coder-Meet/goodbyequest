import AxeBuilder from "@axe-core/playwright";
import { expectNoAxeViolations, WCAG_TAGS } from "./support/axe";
import { expect, test } from "./support/fixtures";
import { FIT_WIDTHS, isTruncated, LONG_NAMES, overflowProblems, toastSentenceProblems } from "./support/fit";

/**
 * The component gallery (WP-01) in the demo build. Each test sets the viewport it checks (the 360px
 * phone among them), so the file runs in the desktop project only.
 */
test.skip(({ isMobile }) => isMobile, "Sets its own viewports; the phone checks are the 360px tests.");

const GALLERY = "/__gallery";

const SECTIONS = ["Brand", "Colour", "Type", "The pen", "Icons", "Buttons", "Inputs and choices", "Tags, seats, status", "Rows", "Dialog, sheet, toast", "Loading, empty, error", "Navigation", "Motion", "Contrast"];

test("draws every section of the system without an error", async ({ page, openDemo, consoleErrors }) => {
  await openDemo(GALLERY);
  await expect(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
  for (const name of SECTIONS) {
    await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeAttached();
  }
  await expect(page).toHaveTitle("Component gallery · GoodbyeQuest");
  expect(consoleErrors).toEqual([]);
});

test("loads the self-hosted fonts and draws the brand from its masks", async ({ page, openDemo }) => {
  const fontFiles: string[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith(".woff2")) fontFiles.push(new URL(response.url()).pathname);
  });
  await openDemo(GALLERY);
  // e2e code has no DOM types, so page-side code is passed as text.
  const faces = await page.evaluate<string[][]>(`Promise.all(
    ['14px "Instrument Sans"', '13px "Geist Mono"', '28px "Bricolage Grotesque"'].map((font) =>
      document.fonts.load(font).then((loaded) => loaded.map((face) => face.status + " " + face.family)),
    ),
  )`);
  expect(faces).toEqual([["loaded Instrument Sans"], ["loaded Geist Mono"], ["loaded Bricolage Grotesque"]]);
  expect(fontFiles.every((file) => file.startsWith("/fonts/"))).toBe(true);
  expect(fontFiles).toContain("/fonts/geist-mono-latin-wght-normal.woff2");
  const wordmark = page.getByRole("img", { name: "GoodbyeQuest" }).first();
  await expect(wordmark).toHaveCSS("mask-image", /\/brand\/wordmark\.svg/);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`passes axe (WCAG 2.2 A and AA) in the ${colorScheme} theme (G-21, G-25)`, async ({ page, openDemo }) => {
    await page.emulateMedia({ colorScheme });
    await openDemo(GALLERY);
    await expectNoAxeViolations(page, { colorScheme });
  });
}

// A whole-page axe run does not report the rail's unnamed links (seen with axe-core 4.14 when the
// labels were display:none), while a run scoped to the navigation does, so each width runs both.
for (const { width, height, where, navigation } of [
  { width: 1000, height: 800, where: "with the rail collapsed to icons", navigation: "aside" },
  { width: 360, height: 780, where: "on a 360px phone", navigation: 'nav[aria-label="Main"]' },
]) {
  test(`passes axe (WCAG 2.2 A and AA) ${where} (G-21)`, async ({ page, openDemo }) => {
    await page.setViewportSize({ width, height });
    await openDemo(GALLERY);
    for (const builder of [new AxeBuilder({ page }), new AxeBuilder({ page }).include(navigation)]) {
      const { violations } = await builder.withTags(WCAG_TAGS).analyze();
      const found = violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")}`));
      expect(found).toEqual([]);
    }
  });
}

test("names every rail link while the rail shows icons only (G-21)", async ({ page, openDemo }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openDemo(GALLERY);
  const rail = page.getByRole("complementary", { name: "Main" });
  await expect(rail).toHaveCSS("width", "56px");
  for (const name of ["AI Chat", "Schedule", "Courses", "Watchlist", "Settings"]) {
    await expect(rail.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(rail.getByText("Courses", { exact: true })).toHaveCSS("position", "absolute");
});

test("switches theme from the written choice and keeps it after a reload (G-25)", async ({ page, openDemo }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openDemo(GALLERY);
  const rail = page.getByRole("complementary", { name: "Main" });
  await rail.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(14, 14, 13)");
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.getByRole("complementary", { name: "Main" }).getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
});

test("follows the system before any choice is made, through the tokens alone", async ({ page, openDemo }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDemo(GALLERY);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(14, 14, 13)");
  await page.evaluate('document.documentElement.classList.remove("light", "dark")');
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(14, 14, 13)");
});

test("shows the keyboard focus ring and moves through a written choice with the arrow keys (G-21)", async ({ page, openDemo }) => {
  await openDemo(GALLERY);
  const levels = page.getByRole("radiogroup", { name: "Level" });
  await levels.getByRole("radio", { name: "300+" }).focus();
  await page.keyboard.press("ArrowRight");
  const chosen = levels.getByRole("radio", { name: "400+" });
  await expect(chosen).toBeFocused();
  await expect(chosen).toHaveAttribute("aria-checked", "true");
  await expect(chosen).toHaveCSS("outline-style", "solid");
  await expect(chosen).toHaveCSS("outline-width", "2px");
  await expect(chosen).toHaveCSS("outline-offset", "2px");
});

test("keeps a chosen segment in ink while the pointer is still over it", async ({ page, openDemo, isMobile }) => {
  test.skip(isMobile, "A pointer hover; phones have none.");
  await openDemo(GALLERY);
  const views = page.getByRole("radiogroup", { name: "View" });
  const unchosen = views.getByRole("radio", { name: (await views.getByRole("radio", { checked: false }).first().textContent()) ?? "" });
  await unchosen.click();
  await expect(unchosen).toHaveAttribute("aria-checked", "true");
  // Still under the pointer: the chosen ink holds, not the hover's muted ground.
  const ink = await page.evaluate<string>(`getComputedStyle(document.documentElement).getPropertyValue("--ink").trim()`);
  await expect(unchosen).toHaveCSS("background-color", await page.evaluate<string>(`(() => { const probe = document.createElement("i"); probe.style.color = "hsl(${ink})"; document.body.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; })()`));
});

test("opens a dialog with focus inside, closes it with Escape and returns focus (map D7)", async ({ page, openDemo }) => {
  await openDemo(GALLERY);
  const opener = page.getByRole("button", { name: "Open the confirmation" });
  await opener.click();
  const dialog = page.getByRole("alertdialog", { name: "Stop watching BET 210 LEC 081?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Keep watching" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

/** Ink by day and by night, from the tokens (`--ink`), never Sonner's own white or black. */
const INK = { light: "rgb(20, 20, 18)", dark: "rgb(242, 240, 234)" } as const;
const ON_INK = { light: "rgb(246, 244, 239)", dark: "rgb(14, 14, 13)" } as const;

for (const colorScheme of ["light", "dark"] as const) {
  test(`shows toasts at the top centre, on ink, in the ${colorScheme} theme (G-18, BUG-74)`, async ({ page, openDemo }) => {
    await page.emulateMedia({ colorScheme });
    await openDemo(GALLERY);
    await page.getByRole("button", { name: "Show a toast", exact: true }).click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Added CS 341 LEC 003 to Plan A" });
    await expect(toast).toBeVisible();
    const box = await toast.boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    expect(box).not.toBeNull();
    if (box !== null) {
      expect(box.y).toBeLessThan(48);
      expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(4);
    }
    await expect(toast).toHaveCSS("background-color", INK[colorScheme]);
    await expect(toast.getByText("CS 341 LEC 003")).toHaveCSS("font-family", /Geist Mono/);
  });

  test(`draws an error toast’s close button as a bare cross in the ${colorScheme} theme`, async ({ page, openDemo }) => {
    await page.emulateMedia({ colorScheme });
    await openDemo(GALLERY);
    await page.getByRole("button", { name: "Show an error toast" }).click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t turn the alert on." });
    await expect(toast).toHaveCSS("background-color", INK[colorScheme]);
    const close = toast.locator("[data-close-button]");
    await expect(close).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(close).toHaveCSS("border-top-width", "0px");
    await expect(close).toHaveCSS("color", ON_INK[colorScheme]);
  });
}

// One test per name and width: a toast lasts 4 seconds, and each width shows its own.
for (const kind of ["spaced", "unbroken"] as const) {
  for (const width of FIT_WIDTHS) {
    test(`wraps a toast’s sentence naming the ${kind} 60-character schedule and ends its long action in an ellipsis at ${width}px (rehearsal rerun, ruling 12B)`, async ({ page, openDemo }) => {
      const name = LONG_NAMES[kind];
      await page.setViewportSize({ width, height: 800 });
      await openDemo(GALLERY);
      await page.getByRole("button", { name: `Show a toast with a long ${kind} name` }).click();
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: `Removed CS 341 LEC 003 from ${name}.` });
      await expect(toast).toBeVisible();
      // Held while measured: Sonner pauses a toast under the pointer.
      await toast.hover();
      expect(await toast.evaluate(toastSentenceProblems)).toEqual([]);
      // Nothing reaches past the toast or the screen; only the action’s label may end in an ellipsis.
      expect(await toast.evaluate(overflowProblems, { allowTruncation: true })).toEqual([]);
      const box = await toast.boundingBox();
      expect(box !== null && box.x >= 0 && box.x + box.width <= width).toBe(true);
      const action = toast.getByRole("button", { name: `Open ${name}`, exact: true });
      expect(await action.locator("span").evaluate(isTruncated)).toBe(true);
      await expect(action.locator("span")).toHaveAttribute("title", `Open ${name}`);
    });
  }
}

test("lets a variant replace the primitive’s box: a quiet button, a bare select, a textarea’s rows", async ({ page, openDemo }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDemo(GALLERY);
  for (const name of ["Show all 9", "Clear all"]) {
    const quiet = await page.getByRole("button", { name, exact: true }).first().boundingBox();
    // An underlined word: its line, at least 24px, never the 40px box of a default button.
    expect(quiet?.height).toBeGreaterThanOrEqual(24);
    expect(quiet?.height).toBeLessThan(30);
  }
  const bare = await page.getByRole("combobox", { name: "Schedule to change" }).boundingBox();
  expect(bare?.height).toBe(36);
  const heights = await page.evaluate<number[]>(`(() => {
    const textarea = document.querySelector("textarea");
    if (textarea === null) return [];
    return [2, 6].map((rows) => {
      textarea.rows = rows;
      return textarea.getBoundingClientRect().height;
    });
  })()`);
  expect(heights).toHaveLength(2);
  const [twoRows = 0, sixRows = 0] = heights;
  expect(twoRows).toBeGreaterThanOrEqual(80);
  expect(sixRows).toBeGreaterThan(twoRows + 40);
});

test("fits a 360px screen with no sideways scroll, the tab bar in place of the rail (D8, G-23)", async ({ page, openDemo }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openDemo(GALLERY);
  const overflow = await page.evaluate<number>("document.documentElement.scrollWidth - window.innerWidth");
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole("complementary", { name: "Main" })).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  const button = await page.getByRole("button", { name: "Open the dialog" }).boundingBox();
  expect(button?.height).toBe(44);
  // Every control is 44px under 768px (spec j), the error panel's folded details too.
  const details = await page.getByText("Error details", { exact: true }).boundingBox();
  expect(details?.height).toBe(44);
});

test("with reduced motion, nothing animates and every pen mark is simply there (G-24)", async ({ page, openDemo }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDemo(GALLERY);
  const stepperSlot = page.locator(".stepper > i").first();
  await expect(stepperSlot).toHaveCSS("animation-name", "none");
  const pulsingBar = page.locator(".skeleton-pulse").first();
  await expect(pulsingBar).toHaveCSS("animation-name", "none");
  const panelDuration = await page.evaluate<string>('getComputedStyle(document.documentElement).getPropertyValue("--duration-panel").trim()');
  expect(panelDuration).toBe("0ms");
  await expect(page.locator(".pen-mark").first()).toHaveCSS("clip-path", "none");
});

test("with reduced motion, a phone’s dialog fades in 120ms instead of sliding up (G-24)", async ({ page, openDemo }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 780 });
  await openDemo(GALLERY);
  await page.getByRole("button", { name: "Open the dialog" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCSS("animation-name", "gq-fade-in");
  await expect(dialog).toHaveCSS("animation-duration", "0.12s");
  await expect(dialog).toHaveCSS("animation-timing-function", "linear");
});
