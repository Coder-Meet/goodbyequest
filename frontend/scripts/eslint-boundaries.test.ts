import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Runs the real eslint.config.js over snippets, so a change to the config that opens a boundary
// (FRONTEND-MAP 5.3) fails here instead of going unnoticed.

const BOUNDARY_RULES = new Set([
  "no-restricted-imports",
  "no-restricted-syntax",
  "no-restricted-globals",
  "no-restricted-properties",
  "gq/curly-apostrophes",
]);

const eslint = new ESLint({
  // Only the boundary rules run, and none of them needs type information. With the type-aware
  // parser service off, a snippet can be linted as any path without the file existing.
  ruleFilter: ({ ruleId }) => BOUNDARY_RULES.has(ruleId),
  overrideConfig: [{ files: ["**/*.{ts,tsx}"], languageOptions: { parserOptions: { projectService: false } } }],
});

/** The messages ESLint reports for `code` as if it were the file at `filePath`. */
async function lint(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  if (result === undefined) throw new Error(`ESLint ignored ${filePath}.`);
  return result.messages.map((message) => message.message);
}

type Case = [name: string, filePath: string, code: string];

const CLERK = "Only src/auth/clerk/ may import Clerk";
const DEMO = "Demo code is reachable only from src/main.tsx";
const TEST_HELPERS = "Test helpers import demo code";
const TESTING = "holds test helpers, which import vitest";
const MSW = "MSW is the mock backend";
const SONNER = "Show toasts through notify";
const FEATURE_INTERNALS = "A feature may not import another feature's internals";
const FEATURE_ALIAS = "Import another feature through the @/features/ alias";
const COMPUTED_IMPORT = "Give import() a plain string";
const FETCH = "Only src/api/client.ts calls fetch";
const STORAGE = "Only src/stores/storage.ts touches browser storage";
const RAW_ERROR = "Never show a raw error message";

describe("import boundaries: what is refused", () => {
  const refused: [...Case, expected: string][] = [
    // Clerk
    ["Clerk in app code", "src/app/App.tsx", 'import { useAuth } from "@clerk/react";', CLERK],
    ["a Clerk subpath", "src/features/chat/ChatPage.tsx", 'import { x } from "@clerk/react/internal";', CLERK],
    ["Clerk loaded with import()", "src/app/App.tsx", 'void import("@clerk/react");', CLERK],
    ["Clerk in demo code", "src/demo/start.ts", 'import { useAuth } from "@clerk/react";', CLERK],
    ["Clerk in a test outside the Clerk folder", "src/app/router.test.tsx", 'import { useAuth } from "@clerk/react";', CLERK],

    // Demo code
    ["demo code in app code", "src/shell/AppShell.tsx", 'import { DemoAuthProvider } from "@/demo/DemoAuthProvider";', DEMO],
    ["demo code by relative path", "src/features/chat/ChatPage.tsx", 'import { startDemo } from "../../demo/start";', DEMO],
    ["a fixture in the data layer", "src/api/hooks/terms.ts", 'import watchlist from "@/demo/fixtures/authed/watchlist.json";', DEMO],
    ["demo code re-exported", "src/lib/session.ts", 'export { demoSession } from "@/demo/demoSession";', DEMO],
    ["demo code re-exported whole", "src/lib/session.ts", 'export * from "@/demo/demoSession";', DEMO],
    ["demo code loaded with import() outside main.tsx", "src/app/router.tsx", 'void import("@/demo/start");', DEMO],
    ["a static demo import in main.tsx", "src/main.tsx", 'import { startDemo } from "./demo/start";', DEMO],
    ["demo code in the Clerk folder", "src/auth/clerk/ClerkAuthProvider.tsx", 'import { DEMO_USER } from "@/demo/demoSession";', DEMO],

    // Test helpers and MSW: the way demo code reached a production build before this rule existed.
    ["a test helper in main.tsx", "src/main.tsx", 'import { DemoAuthProvider } from "@/test/zz-helper";', TEST_HELPERS],
    ["a test helper by relative path", "src/app/App.tsx", 'import { server } from "../test/server";', TEST_HELPERS],
    ["a test helper in a feature", "src/features/chat/ChatPage.tsx", 'import { renderWithProviders } from "@/test/render";', TEST_HELPERS],
    ["a test helper loaded with import()", "src/app/App.tsx", 'void import("@/test/render");', TEST_HELPERS],
    ["a testing/ folder helper in app code", "src/shell/AppShell.tsx", 'import { renderWithAuth } from "@/auth/testing/fakeAuth";', TESTING],
    ["a testing/ folder helper by relative path", "src/auth/clerk/ClerkAuthProvider.tsx", 'import { createFakeClerk } from "./testing/fakeClerk";', TESTING],
    ["the data layer's testing.tsx in app code", "src/api/hooks/terms.ts", 'import { renderDataHook } from "../testing";', TESTING],
    ["a testing helper loaded with import()", "src/app/App.tsx", 'void import("@/api/testing");', TESTING],
    ["MSW in app code", "src/api/client.ts", 'import { http } from "msw";', MSW],
    ["an MSW subpath", "src/main.tsx", 'import { setupWorker } from "msw/browser";', MSW],
    ["an MSW dependency", "src/app/App.tsx", 'import { x } from "@mswjs/interceptors";', MSW],
    ["MSW loaded with import()", "src/main.tsx", 'void import("msw/browser");', MSW],

    // Sonner
    ["sonner in a page", "src/features/settings/SettingsPage.tsx", 'import { toast } from "sonner";', SONNER],
    ["sonner in a test", "src/app/router.test.tsx", 'import { toast } from "sonner";', SONNER],

    // Features
    ["another feature by alias", "src/features/chat/ChatPage.tsx", 'import { x } from "@/features/schedule/lib/blocks";', FEATURE_INTERNALS],
    ["another feature's page", "src/features/chat/ChatPage.tsx", 'import { Component } from "@/features/schedule/SchedulePage";', FEATURE_INTERNALS],
    ["the tour's internals", "src/features/settings/SettingsPage.tsx", 'import { steps } from "@/features/tour/steps";', FEATURE_INTERNALS],
    ["another feature by relative path", "src/features/chat/ChatPage.tsx", 'import { x } from "../schedule/lib/blocks";', FEATURE_ALIAS],
    ["another feature by a path through features/", "src/features/chat/components/Composer.tsx", 'import { x } from "../../../features/schedule/lib/blocks";', FEATURE_ALIAS],
    ["a shared feature by relative path", "src/features/chat/components/Composer.tsx", 'import { x } from "../../../features/course-kit/seats";', FEATURE_ALIAS],
    ["another feature loaded with import()", "src/features/chat/ChatPage.tsx", 'void import("@/features/schedule/lib/blocks");', FEATURE_INTERNALS],
    ["another feature in a feature's test", "src/features/chat/ChatPage.test.tsx", 'import { x } from "@/features/schedule/lib/blocks";', FEATURE_INTERNALS],

    // Computed import()
    ["import() of a template literal", "src/main.tsx", "void import(`@/demo/start`);", COMPUTED_IMPORT],
    ["import() of a built path", "src/app/router.tsx", 'const name = "start"; void import("@/demo/" + name);', COMPUTED_IMPORT],

    // fetch and browser storage
    ["fetch", "src/features/chat/ChatPage.tsx", 'void fetch("/api/ping");', FETCH],
    ["window.fetch", "src/lib/ping.ts", 'void window.fetch("/api/ping");', FETCH],
    ["globalThis.fetch", "src/lib/ping.ts", 'void globalThis.fetch("/api/ping");', FETCH],
    ["fetch in the storage module", "src/stores/storage.ts", 'void fetch("/api/ping");', FETCH],
    ["localStorage", "src/features/chat/ChatPage.tsx", 'localStorage.setItem("a", "b");', STORAGE],
    ["window.sessionStorage", "src/shell/AppShell.tsx", 'window.sessionStorage.clear();', STORAGE],
    ["localStorage in the API client", "src/api/client.ts", 'localStorage.getItem("token");', STORAGE],

    // Raw error text
    ["err.message in JSX", "src/app/RouteError.tsx", "export const View = ({ err }: { err: Error }) => <p>{err.message}</p>;", RAW_ERROR],
    ["query.error.message in an attribute", "src/app/RouteError.tsx", "export const View = ({ query }: { query: { error: Error } }) => <p title={query.error.message} />;", RAW_ERROR],
    ["loadError.message in a notify call", "src/lib/report.ts", "declare const notify: { error(text: string): void }; export const report = (loadError: Error) => notify.error(loadError.message);", RAW_ERROR],
    ["error.message in a test's JSX", "src/app/errorScreens.test.tsx", "export const View = ({ error }: { error: Error }) => <p>{error.message}</p>;", RAW_ERROR],
  ];

  it.each(refused)("%s", async (_name, filePath, code, expected) => {
    const messages = await lint(filePath, code);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(expected);
  });
});

describe("import boundaries: what is allowed", () => {
  const allowed: Case[] = [
    ["Clerk in the Clerk folder", "src/auth/clerk/ClerkAuthProvider.tsx", 'import { ClerkProvider } from "@clerk/react";'],
    ["Clerk and test helpers in the Clerk folder's testing/ helpers", "src/auth/clerk/testing/fakeClerk.ts", 'import { ClerkAPIResponseError } from "@clerk/react/errors";\nimport { server } from "@/test/server";'],
    ["Clerk and test helpers in a Clerk test", "src/auth/clerk/ClerkAuthProvider.test.tsx", 'import { ClerkProvider } from "@clerk/react";\nimport { server } from "@/test/server";'],
    ["the demo entry loaded with import() in main.tsx", "src/main.tsx", 'void import("./demo/start");'],
    ["demo code, test helpers and MSW in a test", "src/app/router.test.tsx", 'import { http } from "msw";\nimport { demoSession } from "@/demo/demoSession";\nimport { renderWithProviders } from "@/test/render";'],
    ["demo code and MSW in a test helper", "src/test/render.tsx", 'import { setupServer } from "msw/node";\nimport { DemoAuthProvider } from "@/demo/DemoAuthProvider";'],
    ["MSW and test helpers in demo code", "src/demo/handlers/terms.ts", 'import { http } from "msw";\nimport { server } from "@/test/server";\nimport terms from "../fixtures/public/terms.json";'],
    ["testing helpers in tests", "src/auth/RequireAuth.test.tsx", 'import { renderWithAuth } from "./testing/fakeAuth";\nimport { renderDataHook } from "@/api/testing";'],
    ["test helpers, fetch and storage in a testing/ helper", "src/auth/testing/fakeAuth.tsx", 'import { server } from "@/test/server";\nimport { createFakeClerk } from "../clerk/testing/fakeClerk";\nvoid fetch("/api/ping"); localStorage.clear();'],
    ["test helpers in the data layer's testing.tsx", "src/api/testing.tsx", 'import { createTestQueryClient } from "@/test/queryClient";'],
    ["sonner in notify and its test", "src/lib/notify.ts", 'import { toast } from "sonner";'],
    ["sonner and test helpers in the notify test", "src/lib/notify.test.ts", 'import { toast } from "sonner";\nimport { server } from "@/test/server";'],
    ["sonner in the Sonner primitive", "src/components/ui/sonner.tsx", 'import { Toaster } from "sonner";'],
    ["a feature's own files, by alias and by relative path", "src/features/chat/components/Composer.tsx", 'import { x } from "@/features/chat/lib/threads";\nimport { y } from "../lib/threads";'],
    ["the shared features and the tour's entry", "src/features/chat/ChatPage.tsx", 'import { a } from "@/features/course-kit/seats";\nimport { b } from "@/features/ai-kit";\nimport { replayTour } from "@/features/tour";\nimport { ProductTour } from "@/features/tour/index";'],
    ["a page loaded with import() by the router", "src/app/router.tsx", 'void import("@/features/chat/ChatPage");'],
    ["a shared feature loaded with import()", "src/features/chat/ChatPage.tsx", 'void import("@/features/ai-kit/markdown");'],
    ["modules whose names only start like a restricted one", "src/app/App.tsx", 'import { a } from "@/testing-notes";\nimport { b } from "@/demonstration";\nimport { c } from "mswx";\nimport { d } from "sonnerish";'],
    ["fetch in the API client", "src/api/client.ts", 'void fetch("/api/ping");'],
    ["browser storage in the storage module", "src/stores/storage.ts", 'window.localStorage.getItem("a"); sessionStorage.clear();'],
    ["fetch and browser storage in a test", "src/stores/storage.test.ts", 'void fetch("/api/ping"); localStorage.clear();'],
    ["a message field on something that is not an error", "src/features/chat/ChatPage.tsx", "export const View = ({ row }: { row: { message: string } }) => <p>{row.message}</p>;"],
    ["an error message that is not shown", "src/api/errors.ts", "export const isAbort = (error: Error) => error.message.includes(\"aborted\");"],
  ];

  it.each(allowed)("%s", async (_name, filePath, code) => {
    expect(await lint(filePath, code)).toEqual([]);
  });
});

describe("files ESLint stays out of", () => {
  it.each([
    ["the vendored checkout that older clones still have (BUG-52)", "antigravity-awesome-skills/skills/example/index.ts"],
    ["the same checkout's plain scripts", "antigravity-awesome-skills/scripts/build.js"],
    ["the production build", "dist/assets/index.js"],
    ["the demo build", "dist-demo/assets/index.js"],
    ["the generated mock service worker", "demo-public/mockServiceWorker.js"],
  ])("%s", async (_name, filePath) => {
    expect(await eslint.isPathIgnored(filePath)).toBe(true);
  });

  it("but lints the app and the tooling", async () => {
    expect(await eslint.isPathIgnored("src/main.tsx")).toBe(false);
    expect(await eslint.isPathIgnored("scripts/check-no-demo.mjs")).toBe(false);
  });
});

describe("copy: curly apostrophes (lead ruling 13a)", () => {
  const STRAIGHT = "Write a curly apostrophe";
  it.each([
    ["JSX text", "src/features/chat/Thing.tsx", "export const A = () => <p>Couldn't load</p>;"],
    ["a JSX attribute", "src/features/chat/Thing.tsx", 'export const A = () => <button aria-label="Don\'t send" />;'],
    ["a string in a JSX expression", "src/features/chat/Thing.tsx", 'export const A = () => <p>{"UW\'s data"}</p>;'],
    ["a template in a JSX expression", "src/features/chat/Thing.tsx", "export const A = ({ n }: { n: string }) => <p>{`${n} isn't open`}</p>;"],
    ["any string in a copy module", "src/features/watchlist/copy.ts", 'export const LINE = "It\'s full.";'],
    ["a template in a copy module", "src/features/ai-kit/proposals/proposalCopy.ts", "export const line = (n: string) => `${n} wasn't applied.`;"],
    ["a string in the landing content", "src/features/landing/content.ts", 'export const lede = "You can\'t enrol here.";'],
  ])("refuses a straight apostrophe in %s", async (_name, filePath, code) => {
    expect(await lint(filePath, code)).toContain(`${STRAIGHT} (’) in copy a student reads (lead ruling 13a).`);
  });

  it.each([
    ["curly apostrophes in JSX", "src/features/chat/Thing.tsx", "export const A = () => <p>Couldn’t load</p>;"],
    ["a single-quoted code string outside JSX", "src/features/chat/thing.ts", "export const selector = \"[data-x='y']\";"],
    ["a backend sentence in app code that is not a copy module", "src/api/errors.ts", 'export const fromServer = "It\'s a server sentence";'],
    ["demo backend text", "src/demo/schedules.ts", 'export const refusal = "This section isn\'t offered in this schedule\'s term.";'],
  ])("allows %s", async (_name, filePath, code) => {
    expect((await lint(filePath, code)).filter((message) => message.startsWith(STRAIGHT))).toEqual([]);
  });
});
