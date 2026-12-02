import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";

/**
 * Every route of FRONTEND-MAP 5.9 opens in the demo build without a console error, shows a page
 * (its own, not the 404 or the error screen) with the "Demo data" banner, and passes axe in both
 * themes. Page packages replace the placeholders; the checks hold for the real pages too.
 */
const ROUTES: readonly { path: string; landsOn?: string; notFound?: true }[] = [
  { path: "/" },
  // A demo build starts signed in, so the sign-in page sends on into the app (AU-02); the
  // signed-out page itself is checked, axe and console included, by e2e/auth.spec.ts.
  // The chat opens the demo student's last conversation in place of /app/chat (CH-02).
  { path: "/auth", landsOn: "/app/chat/9301" },
  { path: "/sign-in/factor-one", landsOn: "/app/chat/9301" },
  { path: "/sign-up", landsOn: "/app/chat/9301" },
  { path: "/app", landsOn: "/app/chat/9301" },
  { path: "/app/chat", landsOn: "/app/chat/9301" },
  { path: "/app/chat/9254" },
  { path: "/app/schedule" },
  { path: "/app/courses" },
  { path: "/app/courses/CS%20341" },
  { path: "/app/professors/7243" },
  { path: "/app/watchlist" },
  { path: "/app/settings" },
  { path: "/app/no-such-page", notFound: true },
  { path: "/no-such-page", notFound: true },
  { path: "/__gallery" },
];

const NOT_FOUND = "Page not found";
const ERROR_SCREEN = "This page broke\\.";

for (const route of ROUTES) {
  test(`${route.path} renders in the demo build, without console errors, and passes axe`, async ({ page, openDemo, consoleErrors }) => {
    await openDemo(route.path);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeVisible();
    if (route.notFound === true) await expect(heading).toHaveText(NOT_FOUND);
    else await expect(heading).not.toHaveText(new RegExp(`^(${NOT_FOUND}|${ERROR_SCREEN})$`));
    await expect(page).toHaveURL((url) => url.pathname === (route.landsOn ?? route.path));
    await expect(page.getByRole("complementary", { name: "Demo mode" })).toHaveText("Demo data");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });
}

test("keeps the destination when an old Clerk path redirects", async ({ page, openDemo }) => {
  await openDemo("/sign-in/factor-one?redirect=%2Fapp%2Fwatchlist");
  await expect(page).toHaveURL(/\/app\/watchlist$/);
});

test.describe("the mock backend in the browser", () => {
  test.use({ scenario: "sparse" });

  test("answers API calls through the service worker in the chosen scenario, and the banner names it", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    await expect(page.getByRole("complementary", { name: "Demo mode" })).toHaveText("Demo data · sparse");
    const terms = await page.evaluate("fetch('/api/terms').then((response) => response.json())");
    expect(terms).toEqual({ terms: [{ term_code: "1271", label: "Winter 2027", is_default: true, is_active: true }], current_term: "1271" });
  });

  test("answers a route the demo does not have with FastAPI’s 404 and a console error, without touching the network", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/courses");
    // Through the network, vite preview would proxy this to a backend on port 8000; FastAPI's JSON 404 can only come from the demo.
    const answer = await page.evaluate(
      "fetch('/api/watchlist/test-notify', { method: 'POST' }).then(async (response) => [response.status, await response.json()])",
    );
    expect(answer).toEqual([404, { detail: "Not Found" }]);
    expect(consoleErrors.join("\n")).toContain("Demo backend: no handler for POST /api/watchlist/test-notify");
  });

  test("keeps the tab’s scenario on pages loaded without ?scenario=, reloads included", async ({ page, openDemo }) => {
    await openDemo("/app/courses");
    const banner = page.getByRole("complementary", { name: "Demo mode" });
    await page.goto("/app/watchlist");
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    await expect(banner).toHaveText("Demo data · sparse");
    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    expect(new URL(page.url()).searchParams.has("scenario")).toBe(false);
    await expect(banner).toHaveText("Demo data · sparse");
  });

  test("keeps data changes until the page reloads", async ({ page, openDemo }) => {
    await openDemo("/app/schedule");
    const created = await page.evaluate(
      "fetch('/api/schedules', { method: 'POST', headers: { Authorization: 'Bearer demo-token', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Draft' }) }).then((response) => response.json())",
    );
    expect(created).toMatchObject({ id: 421, name: "Draft", term: "1271" });
    const listed = await page.evaluate("fetch('/api/schedules', { headers: { Authorization: 'Bearer demo-token' } }).then((response) => response.json()).then((schedules) => schedules.map((schedule) => schedule.name))");
    expect(listed).toEqual(["Draft", "Plan A", "Backup (mostly online)"]);
    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    const afterReload = await page.evaluate("fetch('/api/schedules', { headers: { Authorization: 'Bearer demo-token' } }).then((response) => response.json()).then((schedules) => schedules.length)");
    expect(afterReload).toBe(2);
  });
});
